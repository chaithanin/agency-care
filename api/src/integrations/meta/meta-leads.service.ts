import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { CatchCron } from '../../common/catch-cron';
import { CustomerIndex, buildIndex, emailKey, phoneKeysOf } from '../zoho/zoho-import.rules';
import { MetaConnectionService } from './meta-connection.service';
import {
  LEAD_FIELDS, MetaLead, answersOf, attributionOf, blanksFromLead, channelOfPlatform, contactOf, customerFromLead,
  decide, externalIdOfLead,
} from './meta-leads.rules';

type Ctx = { pageId: string | null; formName: string | null };
type Result = 'new' | 'link_email' | 'link_phone' | 'possible_duplicate' | 'already_imported' | 'error' | 'skipped';

/**
 * Lead Ads → Online Lead (2026-11-26, Meta Ads Management Center phase 2).
 *
 * Leads arrive two ways, and either alone is enough:
 *   - every 15 minutes, the forms of each ENABLED Page are read for leads newer than the last one
 *     seen (the first read goes back 7 days; an administrator can read back up to 90);
 *   - Meta's `leadgen` webhook, signed with the app secret, brings one within seconds.
 * The leadgen id is unique in `meta_lead_events`, so the two never create the same lead twice.
 *
 * Reads only, at Meta. Writes only here: an Online Lead (unassigned, no follow-up date, no message
 * to anyone), or records on the customer the lead already is. META_LEADS_DISABLED=true stops it.
 */
@Injectable()
export class MetaLeadsService {
  private readonly logger = new Logger(MetaLeadsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly conn: MetaConnectionService,
  ) {}

  private get disabled() { return process.env.META_LEADS_DISABLED === 'true'; }

  private async enabledPages() {
    return this.prisma.metaAsset.findMany({ where: { kind: 'page', enabled: true, visible: true } }).catch(() => []);
  }

  /** A Page's own token, obtained with the system user's. Held for this run only, never stored. */
  private async pageToken(sys: string, pageId: string): Promise<string> {
    const r = await this.conn.read(sys, `/${pageId}`, { fields: 'access_token' });
    return r.ok && typeof r.body.access_token === 'string' ? (r.body.access_token as string) : sys;
  }

  /**
   * The instant forms on one ENABLED Page, for the ad draft editor (phase 3). Read only. An error is
   * returned in words rather than thrown, so the editor can still be used with a form id typed in.
   */
  async forms(pageId: string): Promise<{ forms: { id: string; name: string; status: string }[]; error?: string }> {
    if (!/^\d+$/.test(pageId)) return { forms: [], error: 'Not a Page id' };
    const page = (await this.enabledPages()).find((p) => p.metaId === pageId);
    if (!page) return { forms: [], error: 'That Page is not enabled on Settings → Meta' };
    const sys = await this.conn.systemToken();
    if (!sys) return { forms: [], error: 'Meta is not connected' };
    const token = await this.pageToken(sys, pageId);
    const r = await this.conn.readAll(token, `/${pageId}/leadgen_forms`, { fields: 'id,name,status', limit: '100' });
    if (!r.ok) return { forms: [], error: r.error.message };
    return {
      forms: r.rows
        .map((f) => ({ id: String(f.id ?? ''), name: String(f.name ?? ''), status: String(f.status ?? '') }))
        .filter((f) => /^\d+$/.test(f.id)),
    };
  }

  private async index(): Promise<CustomerIndex> {
    const rows = await this.prisma.customerLead.findMany({ select: { id: true, email: true, phone: true, mobile: true, externalRecordId: true } });
    return buildIndex(rows);
  }

  private static remember(idx: CustomerIndex, id: string, c: { email: string | null; phone: string | null }, externalId: string) {
    const add = (m: Map<string, Set<string>>, k: string) => { const s = m.get(k) ?? new Set(); s.add(id); m.set(k, s); };
    idx.byExternal.set(externalId, id);
    const e = emailKey(c.email);
    if (e) add(idx.byEmail, e);
    for (const p of phoneKeysOf([c.phone])) add(idx.byPhone, p);
  }

  @Cron('*/15 * * * *')
  @CatchCron()
  async scheduled() {
    if (this.disabled) return;
    if (!(await this.conn.systemToken())) return; // not connected: nothing to read, every 15 minutes
    if (!(await this.enabledPages()).length) return;
    const r = await this.poll(null);
    this.logger.log(`Meta leads: ${r.read} read from ${r.forms} form(s) on ${r.pages} Page(s) — ${r.created} new, ${r.linked} joined, ${r.duplicates} possible duplicate(s), ${r.already} already here, ${r.errors} error(s)`);
    for (const w of r.warnings) this.logger.warn(`Meta leads: ${w}`);
  }

  /** Read the enabled Pages' forms. `days` (1–90) reads back that far; otherwise from the last lead seen. */
  async poll(userId: string | null, days?: number) {
    const totals = { pages: 0, forms: 0, read: 0, created: 0, linked: 0, duplicates: 0, already: 0, errors: 0, warnings: [] as string[] };
    if (this.disabled) { totals.warnings.push('META_LEADS_DISABLED is set'); return totals; }
    const sys = await this.conn.systemToken();
    if (!sys) { totals.warnings.push('Meta is not connected'); return totals; }
    const pages = await this.enabledPages();
    totals.pages = pages.length;
    const idx = await this.index();
    const back = days && days >= 1 && days <= 90 ? Math.floor(days) : null;

    for (const page of pages) {
      const token = await this.pageToken(sys, page.metaId);
      const forms = await this.conn.readAll(token, `/${page.metaId}/leadgen_forms`, { fields: 'id,name,status', limit: '100' });
      if (!forms.ok) { totals.warnings.push(`${page.name}: forms not read — ${forms.error.message}`); continue; }
      for (const form of forms.rows) {
        const formId = String(form.id ?? '');
        if (!/^\d+$/.test(formId)) continue;
        totals.forms += 1;
        const last = back ? null : await this.prisma.metaLeadEvent.findFirst({ where: { formId }, orderBy: { leadCreatedAt: 'desc' }, select: { leadCreatedAt: true } });
        const sinceMs = back ? Date.now() - back * 86_400_000
          : last?.leadCreatedAt ? last.leadCreatedAt.getTime() - 3_600_000 // an hour of overlap; the unique id makes it free
            : Date.now() - 7 * 86_400_000;
        const leads = await this.conn.readAll(token, `/${formId}/leads`, {
          fields: LEAD_FIELDS.join(','), limit: '100',
          filtering: JSON.stringify([{ field: 'time_created', operator: 'GREATER_THAN', value: Math.floor(sinceMs / 1000) }]),
        });
        if (!leads.ok) { totals.warnings.push(`${page.name} / ${String(form.name ?? formId)}: leads not read — ${leads.error.message}`); continue; }
        for (const lead of leads.rows) {
          totals.read += 1;
          const r = await this.ingest(lead as unknown as MetaLead, { pageId: page.metaId, formName: typeof form.name === 'string' ? form.name : null }, 'poll', idx);
          if (r === 'new') totals.created += 1;
          else if (r === 'link_email' || r === 'link_phone') totals.linked += 1;
          else if (r === 'possible_duplicate') { totals.created += 1; totals.duplicates += 1; }
          else if (r === 'already_imported') totals.already += 1;
          else if (r === 'error') totals.errors += 1;
        }
      }
    }
    if (userId) this.audit.log(userId, 'create', 'meta_leads', undefined, { ...totals, warnings: totals.warnings.length, days: back });
    return totals;
  }

  /** The webhook's leads: each is fetched by id with its Page's token, then taken in like any other. */
  async fromWebhook(changes: { leadgenId: string; pageId: string | null; formId: string | null }[]) {
    if (this.disabled || !changes.length) return;
    const sys = await this.conn.systemToken();
    if (!sys) return;
    const enabled = new Set((await this.enabledPages()).map((p) => p.metaId));
    let idx: CustomerIndex | null = null;
    for (const c of changes) {
      if (!c.pageId || !enabled.has(c.pageId)) { this.logger.log(`Meta leads: webhook lead for a Page that is not enabled — ignored`); continue; }
      const seen = await this.prisma.metaLeadEvent.findUnique({ where: { leadgenId: c.leadgenId }, select: { outcome: true } });
      if (seen && seen.outcome !== 'error') continue;
      const token = await this.pageToken(sys, c.pageId);
      const lead = await this.conn.read(token, `/${c.leadgenId}`, { fields: LEAD_FIELDS.join(',') });
      if (!lead.ok) { this.logger.warn(`Meta leads: webhook lead not read — ${lead.error.message}; the 15-minute read will try again`); continue; }
      const form = c.formId ? await this.conn.read(token, `/${c.formId}`, { fields: 'name' }) : null;
      idx ??= await this.index();
      await this.ingest(lead.body as unknown as MetaLead, { pageId: c.pageId, formName: form?.ok && typeof form.body.name === 'string' ? (form.body.name as string) : null }, 'webhook', idx);
    }
  }

  /**
   * One lead in. The event row is claimed FIRST (unique leadgen id), so a webhook and a read that
   * see the same lead at the same moment cannot both create it. A failure leaves `error`, which the
   * next read retries.
   */
  async ingest(lead: MetaLead, ctx: Ctx, via: 'webhook' | 'poll', idx: CustomerIndex): Promise<Result> {
    if (!lead?.id || !/^\d+$/.test(String(lead.id))) return 'skipped';
    const answers = answersOf(lead);
    const contact = contactOf(answers);
    const created = lead.created_time ? new Date(lead.created_time.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) : null;
    const base = {
      pageId: ctx.pageId, formId: lead.form_id ?? null, formName: ctx.formName,
      campaignId: lead.campaign_id ?? null, campaignName: lead.campaign_name ?? null, adId: lead.ad_id ?? null, adName: lead.ad_name ?? null,
      platform: channelOfPlatform(lead.platform), organic: !!lead.is_organic,
      leadCreatedAt: created && !Number.isNaN(created.getTime()) ? created : null,
      receivedVia: via, answers: answers as never,
    };

    // claim
    // a `pending` row older than 15 minutes is a run that died half way — retried, never lost
    const stale = new Date(Date.now() - 15 * 60_000);
    const seen = await this.prisma.metaLeadEvent.findUnique({ where: { leadgenId: lead.id }, select: { outcome: true, createdAt: true } });
    if (seen && !(seen.outcome === 'error' || (seen.outcome === 'pending' && seen.createdAt < stale))) return 'skipped';
    try {
      if (seen) {
        const n = await this.prisma.metaLeadEvent.updateMany({
          where: { leadgenId: lead.id, OR: [{ outcome: 'error' }, { outcome: 'pending', createdAt: { lt: stale } }] },
          data: { outcome: 'pending', error: null, createdAt: new Date() },
        });
        if (!n.count) return 'skipped';
      } else {
        await this.prisma.metaLeadEvent.create({ data: { leadgenId: lead.id, ...base, outcome: 'pending' } });
      }
    } catch {
      return 'skipped'; // the other path claimed it a moment ago
    }

    try {
      const attribution = attributionOf(lead, ctx);
      const leadRecord = { leadgenId: lead.id, formName: ctx.formName, answers, receivedVia: via };

      // already here: brought in by the Zoho import (its Social Lead ID is this leadgen id), or before
      const known = idx.byExternal.get(externalIdOfLead(lead.id))
        ?? (await this.prisma.customerRecord.findFirst({
          where: { kind: 'attribution', data: { path: ['socialLeadId'], equals: lead.id } }, select: { customerLeadId: true },
        }))?.customerLeadId;
      if (known) {
        await this.finish(lead.id, base, 'already_imported', known, []);
        return 'already_imported';
      }

      const d = decide(contact, idx);
      if (d.outcome === 'link_email' || d.outcome === 'link_phone') {
        const id = d.customerId!;
        const existing = await this.prisma.customerLead.findUnique({ where: { id }, select: { email: true, phone: true } });
        const fill = existing ? blanksFromLead(existing, contact) : {};
        if (Object.keys(fill).length) await this.prisma.customerLead.update({ where: { id }, data: fill });
        await this.prisma.customerRecord.createMany({
          data: [
            { customerLeadId: id, kind: 'attribution', data: attribution as never },
            { customerLeadId: id, kind: 'meta_lead', data: { ...leadRecord, filled: fill } as never },
          ],
        });
        await this.finish(lead.id, base, d.outcome, id, []);
        return d.outcome;
      }

      const row = await this.prisma.customerLead.create({
        data: customerFromLead(lead, contact, { formName: ctx.formName, now: new Date() }) as never, select: { id: true },
      });
      await this.prisma.customerRecord.createMany({
        data: [
          { customerLeadId: row.id, kind: 'attribution', data: attribution as never },
          { customerLeadId: row.id, kind: 'meta_lead', data: { ...leadRecord, possibleDuplicates: d.candidates } as never },
        ],
      });
      MetaLeadsService.remember(idx, row.id, contact, externalIdOfLead(lead.id));
      await this.finish(lead.id, base, d.outcome, row.id, d.candidates);
      return d.outcome;
    } catch (e) {
      const why = (e as Error).message.slice(0, 500);
      this.logger.warn(`Meta leads: lead ${lead.id} not taken in — ${why}`);
      await this.prisma.metaLeadEvent.update({ where: { leadgenId: lead.id }, data: { outcome: 'error', error: why } }).catch(() => undefined);
      return 'error';
    }
  }

  private async finish(leadgenId: string, base: Record<string, unknown>, outcome: string, customerLeadId: string, candidates: string[]) {
    await this.prisma.metaLeadEvent.update({ where: { leadgenId }, data: { ...base, outcome, customerLeadId, candidates } as never });
  }

  /** What arrived, newest first, for the Meta Leads page. */
  async list(q: { days?: string; outcome?: string }) {
    const days = Math.min(Math.max(Number(q.days) || 30, 1), 365);
    const where: Record<string, unknown> = { createdAt: { gte: new Date(Date.now() - days * 86_400_000) } };
    if (q.outcome && q.outcome !== 'all') where.outcome = q.outcome;
    const rows = await this.prisma.metaLeadEvent.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });
    const ids = [...new Set(rows.map((r) => r.customerLeadId).filter((x): x is string => !!x))];
    const customers = ids.length ? await this.prisma.customerLead.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, ownerIds: true } }) : [];
    const byId = new Map(customers.map((c) => [c.id, c]));
    const counts = await this.prisma.metaLeadEvent.groupBy({ by: ['outcome'], where: { createdAt: where.createdAt as never }, _count: { _all: true } });
    return {
      days,
      counts: Object.fromEntries(counts.map((c) => [c.outcome, c._count._all])),
      rows: rows.map((r) => ({
        id: r.id, leadgenId: r.leadgenId, createdAt: r.createdAt, leadCreatedAt: r.leadCreatedAt, receivedVia: r.receivedVia,
        outcome: r.outcome, error: r.error, platform: r.platform, organic: r.organic,
        formName: r.formName, campaignName: r.campaignName, adName: r.adName,
        customer: r.customerLeadId ? { id: r.customerLeadId, name: byId.get(r.customerLeadId)?.name ?? null, assigned: !!byId.get(r.customerLeadId)?.ownerIds.length } : null,
        candidates: r.candidates,
      })),
    };
  }
}
