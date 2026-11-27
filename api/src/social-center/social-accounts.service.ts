import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { RequestUser } from '../common/current-user.decorator';
import {
  BULK_ACTIONS, BulkAction, GROUP_KINDS, MANUAL_TYPES, MAX_BULK, ManualType, TYPE_LABEL, canManageAccounts, cleanManualAccount, parseCsv, seesAllAccounts, typeFromCsv,
} from './social-center.rules';

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * Social Center → Accounts and groups (2026-11-27, phase 1).
 *
 * Manual accounts are rows in social_accounts with connection_type 'manual': no token, no cipher,
 * account_ref `manual:<random>` so the unique (platform, account_ref) can never collide with a real
 * connection. The older Social Media module lists and publishes only connection_type 'oauth'.
 */
@Injectable()
export class SocialAccountsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private assertManager(me: RequestUser) {
    if (!canManageAccounts(me)) throw new ForbiddenException('A manager manages the account records');
  }

  /** The people an account can be assigned to: active marketing staff and managers. */
  async staff() {
    const roles = ['marketing', 'manager', 'super_admin', 'admin'] as never[];
    const rows = await this.prisma.user.findMany({
      where: { isActive: true, OR: [{ role: { in: roles } }, { activeRole: { in: roles } }] },
      select: { id: true, name: true }, orderBy: { name: 'asc' },
    });
    return { staff: rows };
  }

  async list(me: RequestUser, q: { search?: string; platform?: string; status?: string; groupId?: string; assigneeId?: string; connection?: string }) {
    const where: Record<string, unknown> = { connectionType: { in: q.connection === 'manual' || q.connection === 'meta' ? [q.connection] : ['manual', 'meta'] }, deletedAt: null };
    if (q.platform === 'facebook' || q.platform === 'instagram') where.platform = q.platform;
    if (q.status === 'active') where.status = 'active';
    if (q.status === 'inactive') where.status = 'inactive';
    if (q.search?.trim()) {
      const s = q.search.trim();
      where.OR = [{ accountName: { contains: s, mode: 'insensitive' } }, { username: { contains: s, mode: 'insensitive' } }, { ownerName: { contains: s, mode: 'insensitive' } }, { notes: { contains: s, mode: 'insensitive' } }];
    }
    if (q.groupId) where.memberships = { some: { groupId: q.groupId } };
    if (q.assigneeId) where.assignees = { some: { userId: q.assigneeId } };
    // security review: marketing staff see the accounts assigned to them, managers all
    if (!seesAllAccounts(me)) where.AND = [{ assignees: { some: { userId: me.id } } }];
    const rows = await this.prisma.socialAccount.findMany({
      where, orderBy: [{ platform: 'asc' }, { accountName: 'asc' }], take: 2000,
      select: {
        id: true, platform: true, connectionType: true, accountType: true, accountName: true, username: true, profileUrl: true,
        ownerName: true, notes: true, status: true, lastConfirmedAt: true, createdAt: true,
        memberships: { select: { group: { select: { id: true, name: true, kind: true } } } },
        assignees: { select: { userId: true } },
      },
    });
    const userIds = [...new Set(rows.flatMap((r) => r.assignees.map((a) => a.userId)))];
    const names = new Map((userIds.length ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : []).map((u) => [u.id, u.name]));
    return {
      accounts: rows.map((r) => ({
        id: r.id, platform: r.platform, connectionType: r.connectionType, accountType: r.accountType,
        typeLabel: r.accountType ? TYPE_LABEL[r.accountType] ?? r.accountType : null,
        name: r.accountName, handle: r.username, profileUrl: r.profileUrl, ownerName: r.ownerName, notes: r.notes,
        status: r.status, lastConfirmedAt: r.lastConfirmedAt, createdAt: r.createdAt,
        groups: r.memberships.map((m) => m.group),
        assignees: r.assignees.map((a) => ({ id: a.userId, name: names.get(a.userId) ?? 'Unknown' })),
      })),
    };
  }

  private async findManual(id: string) {
    const a = await this.prisma.socialAccount.findUnique({ where: { id } });
    if (!a || a.deletedAt || a.connectionType === 'oauth') throw new NotFoundException('Account not found');
    return a;
  }

  /** Same platform and the same profile link or handle = the same account, registered twice. */
  private async duplicateOf(type: ManualType, handle: string | null, profileUrl: string | null, exceptId?: string) {
    const platform = MANUAL_TYPES[type].platform;
    const or: Record<string, unknown>[] = [];
    if (handle) or.push({ username: { equals: handle, mode: 'insensitive' } });
    if (profileUrl) or.push({ profileUrl: { equals: profileUrl, mode: 'insensitive' } });
    if (!or.length) return null;
    return this.prisma.socialAccount.findFirst({
      where: { platform, connectionType: 'manual', deletedAt: null, OR: or, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true, accountName: true },
    });
  }

  async create(me: RequestUser, body: unknown) {
    this.assertManager(me);
    const { value, problems } = cleanManualAccount(body);
    if (!value) throw new BadRequestException(problems.join('; '));
    const dup = await this.duplicateOf(value.accountType, value.handle, value.profileUrl);
    if (dup) throw new ConflictException(`Already registered as ${dup.accountName}`);
    const row = await this.prisma.socialAccount.create({
      data: {
        platform: MANUAL_TYPES[value.accountType].platform, accountRef: `manual:${randomBytes(9).toString('hex')}`,
        accountName: value.displayName, username: value.handle, profileUrl: value.profileUrl, ownerName: value.ownerName, notes: value.notes,
        connectionType: 'manual', accountType: value.accountType, status: 'active', connectedById: me.id, createdById: me.id,
      }, select: { id: true },
    });
    this.audit.log(me.id, 'create', 'social_account', row.id, { manual: true, type: value.accountType, name: value.displayName });
    return { id: row.id };
  }

  async update(me: RequestUser, id: string, body: unknown) {
    this.assertManager(me);
    const a = await this.findManual(id);
    if (a.connectionType !== 'manual') throw new BadRequestException('An account connected through Meta is edited on Settings → Meta');
    const merged = { accountType: a.accountType, displayName: a.accountName, handle: a.username, profileUrl: a.profileUrl, ownerName: a.ownerName, notes: a.notes, ...(body as object) };
    const { value, problems } = cleanManualAccount(merged);
    if (!value) throw new BadRequestException(problems.join('; '));
    const dup = await this.duplicateOf(value.accountType, value.handle, value.profileUrl, id);
    if (dup) throw new ConflictException(`Already registered as ${dup.accountName}`);
    await this.prisma.socialAccount.update({
      where: { id },
      data: { platform: MANUAL_TYPES[value.accountType].platform, accountType: value.accountType, accountName: value.displayName, username: value.handle, profileUrl: value.profileUrl, ownerName: value.ownerName, notes: value.notes },
    });
    this.audit.log(me.id, 'update', 'social_account', id, { name: value.displayName });
    return { ok: true };
  }

  /** Off: kept, with its history, and left out of every new batch. On: back in. */
  async setActive(me: RequestUser, id: string, active: boolean) {
    this.assertManager(me);
    const a = await this.findManual(id);
    if (a.connectionType !== 'manual') throw new BadRequestException('An account connected through Meta is switched on Settings → Meta');
    await this.prisma.socialAccount.update({ where: { id }, data: { status: active ? 'active' : 'inactive', deactivatedAt: active ? null : new Date() } });
    this.audit.log(me.id, 'update', 'social_account', id, { status: active ? 'active' : 'inactive' });
    return { ok: true };
  }

  /** Removed from the list. The row stays (soft delete), so its publishing history stays readable. */
  async remove(me: RequestUser, id: string) {
    this.assertManager(me);
    const a = await this.findManual(id);
    if (a.connectionType !== 'manual') throw new BadRequestException('An account connected through Meta is removed on Settings → Meta');
    await this.prisma.socialAccount.update({ where: { id }, data: { deletedAt: new Date(), status: 'inactive', deactivatedAt: a.deactivatedAt ?? new Date() } });
    this.audit.log(me.id, 'delete', 'social_account', id, { name: a.accountName, soft: true });
    return { ok: true };
  }

  async bulk(me: RequestUser, body: { ids?: unknown; action?: unknown; groupId?: unknown; userId?: unknown }) {
    this.assertManager(me);
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(String))] : [];
    if (!ids.length) throw new BadRequestException('Choose at least one account');
    if (ids.length > MAX_BULK) throw new BadRequestException(`At most ${MAX_BULK} accounts at once`);
    const action = (BULK_ACTIONS as readonly string[]).includes(String(body.action)) ? (String(body.action) as BulkAction) : null;
    if (!action) throw new BadRequestException('Unknown action');
    const accounts = await this.prisma.socialAccount.findMany({ where: { id: { in: ids }, deletedAt: null, connectionType: { in: ['manual', 'meta'] } }, select: { id: true, connectionType: true } });
    const found = accounts.map((a) => a.id);
    let changed = 0;
    if (action === 'add_group' || action === 'remove_group') {
      const groupId = str(body.groupId, 40);
      const g = groupId ? await this.prisma.socialAccountGroup.findUnique({ where: { id: groupId } }) : null;
      if (!g) throw new BadRequestException('Choose a group');
      if (action === 'add_group') {
        const r = await this.prisma.socialAccountMembership.createMany({ data: found.map((accountId) => ({ groupId, accountId })), skipDuplicates: true });
        changed = r.count;
      } else changed = (await this.prisma.socialAccountMembership.deleteMany({ where: { groupId, accountId: { in: found } } })).count;
    } else if (action === 'assign' || action === 'unassign') {
      const userId = str(body.userId, 40);
      const u = userId ? await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, isActive: true } }) : null;
      if (!u?.isActive) throw new BadRequestException('Choose an active person');
      if (action === 'assign') changed = (await this.prisma.socialAccountAssignee.createMany({ data: found.map((accountId) => ({ accountId, userId })), skipDuplicates: true })).count;
      else changed = (await this.prisma.socialAccountAssignee.deleteMany({ where: { userId, accountId: { in: found } } })).count;
    } else {
      const manual = accounts.filter((a) => a.connectionType === 'manual').map((a) => a.id);
      const active = action === 'activate';
      changed = (await this.prisma.socialAccount.updateMany({ where: { id: { in: manual } }, data: { status: active ? 'active' : 'inactive', deactivatedAt: active ? null : new Date() } })).count;
    }
    this.audit.log(me.id, 'update', 'social_account', undefined, { bulk: action, accounts: found.length, changed });
    return { ok: true, accounts: found.length, changed, notFound: ids.length - found.length };
  }

  /**
   * CSV import. `commit: false` returns what WOULD happen, row by row, and changes nothing; the page
   * shows it first. `commit: true` creates the rows that are fine and reports the rest.
   */
  async importCsv(me: RequestUser, body: { csv?: unknown; commit?: unknown }) {
    this.assertManager(me);
    const text = typeof body.csv === 'string' ? body.csv : '';
    if (!text.trim()) throw new BadRequestException('Paste or choose a CSV file');
    if (text.length > 2_000_000) throw new BadRequestException('The file is too large (2 MB at most)');
    const rows = parseCsv(text);
    if (!rows.length) throw new BadRequestException('No rows under the header');
    if (rows.length > 1000) throw new BadRequestException('At most 1,000 accounts per import');
    const groups = await this.prisma.socialAccountGroup.findMany({ where: { archived: false } });
    const byGroupName = new Map(groups.map((g) => [g.name.toLowerCase(), g]));
    const emails = [...new Set(rows.map((r) => (r.assignee || r.assignee_email || '').toLowerCase()).filter(Boolean))];
    const users = emails.length ? await this.prisma.user.findMany({ where: { email: { in: emails, mode: 'insensitive' }, isActive: true }, select: { id: true, email: true } }) : [];
    const byEmail = new Map(users.map((u) => [u.email.toLowerCase(), u.id]));
    const seen = new Set<string>();
    const out: { row: number; name: string; outcome: 'create' | 'created' | 'skip'; reason?: string }[] = [];
    let created = 0;
    for (const [i, r] of rows.entries()) {
      const accountType = typeFromCsv(r.type || r.platform || '');
      const { value, problems } = cleanManualAccount({
        accountType, displayName: r.name || r.display_name, handle: r.handle || r.username, profileUrl: r.profile_url || r.url, ownerName: r.owner, notes: r.notes,
      });
      const name = r.name || r.display_name || `(row ${i + 2})`;
      if (!value) { out.push({ row: i + 2, name, outcome: 'skip', reason: problems.join('; ') }); continue; }
      const key = `${value.accountType}|${(value.handle ?? '').toLowerCase()}|${(value.profileUrl ?? '').toLowerCase()}`;
      if ((value.handle || value.profileUrl) && seen.has(key)) { out.push({ row: i + 2, name, outcome: 'skip', reason: 'Listed twice in this file' }); continue; }
      seen.add(key);
      const dup = await this.duplicateOf(value.accountType, value.handle, value.profileUrl);
      if (dup) { out.push({ row: i + 2, name, outcome: 'skip', reason: `Already registered as ${dup.accountName}` }); continue; }
      const groupNames = (r.groups || r.group || '').split(';').map((g) => g.trim()).filter(Boolean);
      const missing = groupNames.filter((g) => !byGroupName.has(g.toLowerCase()));
      const assignee = (r.assignee || r.assignee_email || '').toLowerCase();
      if (assignee && !byEmail.has(assignee)) { out.push({ row: i + 2, name, outcome: 'skip', reason: `No active user ${assignee}` }); continue; }
      if (missing.length) { out.push({ row: i + 2, name, outcome: 'skip', reason: `No group named ${missing.join(', ')} - create it first` }); continue; }
      if (body.commit !== true) { out.push({ row: i + 2, name, outcome: 'create' }); continue; }
      const acc = await this.prisma.socialAccount.create({
        data: {
          platform: MANUAL_TYPES[value.accountType].platform, accountRef: `manual:${randomBytes(9).toString('hex')}`,
          accountName: value.displayName, username: value.handle, profileUrl: value.profileUrl, ownerName: value.ownerName, notes: value.notes,
          connectionType: 'manual', accountType: value.accountType, status: 'active', connectedById: me.id, createdById: me.id,
        }, select: { id: true },
      });
      for (const g of groupNames) await this.prisma.socialAccountMembership.create({ data: { groupId: byGroupName.get(g.toLowerCase())!.id, accountId: acc.id } });
      if (assignee) await this.prisma.socialAccountAssignee.create({ data: { accountId: acc.id, userId: byEmail.get(assignee)! } });
      created += 1;
      out.push({ row: i + 2, name, outcome: 'created' });
    }
    if (body.commit === true) this.audit.log(me.id, 'create', 'social_account', undefined, { import: true, rows: rows.length, created });
    return { committed: body.commit === true, rows: rows.length, created, wouldCreate: out.filter((o) => o.outcome === 'create').length, skipped: out.filter((o) => o.outcome === 'skip').length, results: out };
  }

  // ── groups ──
  async groups() {
    const rows = await this.prisma.socialAccountGroup.findMany({ orderBy: [{ archived: 'asc' }, { kind: 'asc' }, { name: 'asc' }], include: { _count: { select: { memberships: true } } } });
    return { groups: rows.map((g) => ({ id: g.id, name: g.name, kind: g.kind, description: g.description, archived: g.archived, accounts: g._count.memberships })) };
  }

  async saveGroup(me: RequestUser, id: string | null, body: { name?: unknown; kind?: unknown; description?: unknown; archived?: unknown }) {
    this.assertManager(me);
    const name = str(body.name, 120);
    const kind = (GROUP_KINDS as readonly string[]).includes(String(body.kind)) ? String(body.kind) : null;
    if (!id && (!name || !kind)) throw new BadRequestException('A group needs a name and a kind (campaign, brand, project or team)');
    const data: Record<string, unknown> = {};
    if (name) data.name = name;
    if (kind) data.kind = kind;
    if (body.description !== undefined) data.description = str(body.description, 500) || null;
    if (typeof body.archived === 'boolean') data.archived = body.archived;
    try {
      const g = id
        ? await this.prisma.socialAccountGroup.update({ where: { id }, data })
        : await this.prisma.socialAccountGroup.create({ data: { ...(data as { name: string; kind: string }), createdById: me.id } });
      this.audit.log(me.id, id ? 'update' : 'create', 'social_account_group', g.id, data);
      return { id: g.id };
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException('A group of that kind with that name already exists');
      if ((e as { code?: string }).code === 'P2025') throw new NotFoundException('Group not found');
      throw e;
    }
  }
}
