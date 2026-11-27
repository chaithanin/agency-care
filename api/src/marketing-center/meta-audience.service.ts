import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { can } from '../common/role-access';
import type { RequestUser } from '../common/current-user.decorator';
import { MetaConnectionService } from '../integrations/meta/meta-connection.service';
import { MetaPublishService } from './meta-publish.service';
import { PLANNER_ROLES } from './marketing-plan.rules';
import { PUBLISHER_ROLES, writesDisabled } from './meta-publish.rules';
import { AUDIENCE_SCHEMA, audienceRow, audienceWhere, batches, cleanFilter, cleanLookalike } from './meta-audience.rules';

/**
 * Customer-list and lookalike audiences at Meta (2026-11-27, Meta phase 5).
 *
 * Marketing staff define an audience as a filter; a MANAGER sends it, because sending is when
 * customer data (hashed) leaves Agency Care. Only consenting customers are ever in it. Every call
 * goes through MetaPublishService.write: the kill switch, the write log and its idempotency apply.
 */
@Injectable()
export class MetaAudienceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly conn: MetaConnectionService,
    private readonly pub: MetaPublishService,
  ) {}

  private assert(me: RequestUser, roles: readonly string[], what: string) {
    if (!can(me, roles)) throw new ForbiddenException(what);
  }

  /** How many customers a filter reaches: matching, and of those how many Meta could match on. */
  async preview(rawFilter: unknown) {
    const f = cleanFilter(rawFilter);
    const rows = await this.prisma.customerLead.findMany({ where: audienceWhere(f) as never, select: { email: true, phone: true, mobile: true }, take: 200_000 });
    return { filter: f, consenting: rows.length, sendable: rows.filter((r) => audienceRow(r)).length };
  }

  async list() {
    const [rows, accounts, consenting] = await Promise.all([
      this.prisma.metaAudience.findMany({ orderBy: { createdAt: 'desc' } }),
      this.prisma.metaAsset.findMany({ where: { kind: 'ad_account', enabled: true }, select: { metaId: true, name: true, label: true } }).catch(() => []),
      this.prisma.customerLead.count({ where: { marketingConsent: true } }),
    ]);
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return {
      writesDisabled: writesDisabled(),
      consentingCustomers: consenting,
      accounts: accounts.map((a) => ({ id: a.metaId, name: a.label || a.name })),
      audiences: rows.map((r) => ({ ...r, filter: cleanFilter(r.filter), createdBy: names.get(r.createdById) ?? 'Unknown' })),
    };
  }

  async create(me: RequestUser, body: { name?: unknown; accountId?: unknown; filter?: unknown }) {
    this.assert(me, PLANNER_ROLES, 'Only marketing staff and managers define audiences');
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 200) : '';
    if (!name) throw new BadRequestException('Name the audience');
    const accountId = typeof body.accountId === 'string' ? body.accountId.replace(/^act_/, '') : '';
    const acc = /^\d+$/.test(accountId) ? await this.prisma.metaAsset.findUnique({ where: { kind_metaId: { kind: 'ad_account', metaId: accountId } } }) : null;
    if (!acc?.enabled) throw new BadRequestException('Choose an ad account that is enabled on Settings → Meta');
    const row = await this.prisma.metaAudience.create({ data: { name, accountId, filter: cleanFilter(body.filter) as never, createdById: me.id } });
    this.audit.log(me.id, 'create', 'meta_audience', row.id, { name, accountId });
    return { id: row.id };
  }

  /**
   * Send it: create the audience at Meta the first time, then REPLACE its members with the
   * consenting customers the filter reaches now - so a customer who withdrew consent leaves it.
   */
  async sync(me: RequestUser, id: string) {
    this.assert(me, PUBLISHER_ROLES, 'A manager sends an audience to Meta');
    const a = await this.prisma.metaAudience.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Audience not found');
    if (a.kind !== 'customer_list') throw new BadRequestException('A lookalike is built by Meta from its source; it is not sent');
    const token = await this.conn.systemToken();
    if (!token) throw new BadRequestException('Meta is not connected');

    const f = cleanFilter(a.filter);
    const people = await this.prisma.customerLead.findMany({ where: audienceWhere(f) as never, select: { email: true, phone: true, mobile: true }, take: 200_000 });
    const rows = [...new Map(people.map(audienceRow).filter((r): r is [string, string] => !!r).map((r) => [r.join('|'), r])).values()];
    if (!rows.length) throw new BadRequestException('No consenting customer matches this audience, so there is nothing to send');

    const ctx = { draftId: null, userId: me.id };
    let audienceId = a.metaAudienceId;
    if (!audienceId) {
      audienceId = await this.pub.write(token, `audience:${id}:create`, 'audience', `/act_${a.accountId}/customaudiences`, {
        name: a.name, subtype: 'CUSTOM', customer_file_source: 'USER_PROVIDED_ONLY',
        description: 'From Agency Care: consenting customers only, hashed',
      }, ctx, (b) => (typeof b.id === 'string' ? b.id : null));
      await this.prisma.metaAudience.update({ where: { id }, data: { metaAudienceId: audienceId } });
    }

    const n = a.syncs + 1;
    const session = randomInt(1, 2 ** 31 - 1);
    const parts = batches(rows);
    try {
      for (const [i, part] of parts.entries()) {
        await this.pub.write(token, `audience:${id}:sync:${n}:${i}`, 'audience_users', `/${audienceId}/usersreplace`, {
          payload: JSON.stringify({ schema: AUDIENCE_SCHEMA, data: part }),
          session: JSON.stringify({ session_id: session, batch_seq: i + 1, last_batch_flag: i === parts.length - 1, estimated_num_total: rows.length }),
        }, ctx, (b) => (b.num_received != null ? String(b.num_received) : typeof b.audience_id === 'string' ? b.audience_id : null));
      }
    } catch (e) {
      await this.prisma.metaAudience.update({ where: { id }, data: { lastError: (e as Error).message.slice(0, 1000) } });
      throw e;
    }
    await this.prisma.metaAudience.update({ where: { id }, data: { syncs: n, lastSyncedAt: new Date(), lastCount: rows.length, lastError: null } });
    this.audit.log(me.id, 'update', 'meta_audience', id, { sent: rows.length, sync: n });
    return { ok: true, sent: rows.length, metaAudienceId: audienceId };
  }

  /** A lookalike of a customer-list audience that Meta already holds. Spends nothing. */
  async lookalike(me: RequestUser, id: string, body: { country?: unknown; ratio?: unknown }) {
    this.assert(me, PUBLISHER_ROLES, 'A manager makes a lookalike at Meta');
    const src = await this.prisma.metaAudience.findUnique({ where: { id } });
    if (!src?.metaAudienceId || src.kind !== 'customer_list') throw new BadRequestException('Send the customer list to Meta first');
    const spec = cleanLookalike(body);
    if (!spec) throw new BadRequestException('A lookalike needs a 2-letter country and a size from 1% to 10%');
    const token = await this.conn.systemToken();
    if (!token) throw new BadRequestException('Meta is not connected');
    const name = `${src.name} · lookalike ${spec.country} ${Math.round(spec.ratio * 100)}%`;
    const row = await this.prisma.metaAudience.create({
      data: { name, accountId: src.accountId, kind: 'lookalike', sourceId: src.id, lookalike: spec as never, createdById: me.id },
    });
    try {
      const metaId = await this.pub.write(token, `audience:${row.id}:create`, 'audience', `/act_${src.accountId}/customaudiences`, {
        name, subtype: 'LOOKALIKE', origin_audience_id: src.metaAudienceId,
        lookalike_spec: JSON.stringify({ country: spec.country, ratio: spec.ratio, type: 'similarity' }),
      }, { draftId: null, userId: me.id }, (b) => (typeof b.id === 'string' ? b.id : null));
      await this.prisma.metaAudience.update({ where: { id: row.id }, data: { metaAudienceId: metaId, lastSyncedAt: new Date() } });
    } catch (e) {
      await this.prisma.metaAudience.update({ where: { id: row.id }, data: { lastError: (e as Error).message.slice(0, 1000) } });
      throw e;
    }
    this.audit.log(me.id, 'create', 'meta_audience', row.id, { lookalikeOf: src.id, ...spec });
    return { id: row.id };
  }
}
