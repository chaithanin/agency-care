import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { MetaLeadForm } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { CatchCron } from '../../common/catch-cron';
import { CustomerIndex, buildIndex, emailKey, phoneKeysOf } from '../zoho/zoho-import.rules';
import { readAllPhoneKeys } from '../../customer-lead/customer-phones.store';
import { OnlineArrival } from '../../online-sale/online-arrival';
import { MetaConnectionService } from './meta-connection.service';
import {
  LEAD_FIELDS, MetaLead, answersOf, attributionOf, blanksFromLead, channelOfPlatform, contactOf, customerFromLead,
  decide, externalIdOfLead,
} from './meta-leads.rules';
import {
  FIRST_READ_MS, FORMS_PER_RUN, MAX_LEAD_PAGES, formsToRead, isCallLimit, listIsDue, pageHealth, readSince, waitAfterRefusal,
} from './meta-lead-reads.rules';

type Ctx = { pageId: string | null; formName: string | null };
type Result = 'new' | 'link_email' | 'link_phone' | 'possible_duplicate' | 'already_imported' | 'error' | 'skipped' | 'pending';
type ReadError = { code: number | null; message: string; waitMinutes?: number | null };
type Run = {
  sys: string; byHand: boolean; back: number | null; index: () => Promise<CustomerIndex>;
  totals: {
    pages: number; forms: number; read: number; created: number; linked: number; duplicates: number; already: number; errors: number;
    /** Pages left alone because Meta refused them, and forms that were due but not read */
    waiting: number; left: number; warnings: string[];
  };
};

const LIST_FIELDS = 'id,name,status,created_time,leads_count';
const dateOf = (v: unknown) => {
  const d = typeof v === 'string' ? new Date(v.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
const inWords = (ms: number) => (ms >= 5_400_000 ? `${Math.round(ms / 3_600_000)} hours` : `${Math.max(1, Math.round(ms / 60_000))} minutes`);

/**
 * Lead Ads → Online Lead (2026-11-26, Meta Ads Management Center phase 2).
 *
 * Leads arrive two ways, and either alone is enough:
 *   - every 15 minutes, the forms of each ENABLED Page that are due are read from where that form's
 *     last read stopped (the first read goes back 7 days; an administrator can read back up to 90).
 *     Which are due, and how long a Page is left alone when Meta refuses: meta-lead-reads.rules.ts;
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
    @Optional() private readonly arrival?: OnlineArrival,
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
    // a customer's further numbers find them too (#11); none when they cannot be read
    return buildIndex(rows, await readAllPhoneKeys(this.prisma, (e) => this.logger.warn(`Lead Ads: further numbers not read: ${(e as Error)?.message ?? e}`)));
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
    if (!this.prisma.migrationsDone) return; // the first rows of meta_lead_pages say where reading starts
    if (!(await this.conn.systemToken())) return; // not connected: nothing to read, every 15 minutes
    if (!(await this.enabledPages()).length) return;
    const r = await this.poll(null);
    this.logger.log(`Meta leads: ${r.read} read from ${r.forms} form(s) on ${r.pages} Page(s) — ${r.created} new, ${r.linked} joined, ${r.duplicates} possible duplicate(s), ${r.already} already here, ${r.errors} error(s); ${r.left} form(s) still to read, ${r.waiting} Page(s) waiting for Meta's limit`);
    for (const w of r.warnings) this.logger.warn(`Meta leads: ${w}`);
  }

  /**
   * Read the forms that are due on the enabled Pages. `days` (1–90) reads every form back that far:
   * the forms' marks are moved back first, so whatever Meta refuses now is finished by later runs.
   */
  async poll(userId: string | null, days?: number) {
    const totals: Run['totals'] = { pages: 0, forms: 0, read: 0, created: 0, linked: 0, duplicates: 0, already: 0, errors: 0, waiting: 0, left: 0, warnings: [] };
    if (this.disabled) { totals.warnings.push('META_LEADS_DISABLED is set'); return totals; }
    const sys = await this.conn.systemToken();
    if (!sys) { totals.warnings.push('Meta is not connected'); return totals; }
    const pages = await this.enabledPages();
    totals.pages = pages.length;
    const back = days && days >= 1 && days <= 90 ? Math.floor(days) : null;
    // every customer's email and phone: loaded only once a lead has arrived, which most runs have not
    let idx: Promise<CustomerIndex> | null = null;
    const run: Run = { sys, byHand: !!userId, back, index: () => (idx ??= this.index()), totals };

    for (const page of pages) {
      try {
        await this.readPage(page, run);
      } catch (e) { // a timeout on one Page must not keep the others from being read
        const why = (e as Error).message.slice(0, 300);
        totals.warnings.push(`${page.name}: not read — ${why}`);
        await this.prisma.metaLeadPage.updateMany({ where: { pageId: page.metaId }, data: { error: why } }).catch(() => undefined);
      }
    }
    if (userId) this.audit.log(userId, 'create', 'meta_leads', undefined, { ...totals, warnings: totals.warnings.length, days: back });
    return totals;
  }

  private async readPage(asset: { metaId: string; name: string }, run: Run) {
    const { totals } = run;
    const pageId = asset.metaId;
    const now = new Date();
    let page = await this.prisma.metaLeadPage.upsert({
      where: { pageId }, update: {}, create: { pageId, readFrom: new Date(now.getTime() - FIRST_READ_MS) },
    });
    if (run.back) {
      const target = new Date(now.getTime() - run.back * 86_400_000);
      if (page.readFrom > target) page = await this.prisma.metaLeadPage.update({ where: { pageId }, data: { readFrom: target } });
      await this.prisma.metaLeadForm.updateMany({ where: { pageId, readThrough: null }, data: { readThrough: page.readFrom, failedAt: null } });
      await this.prisma.metaLeadForm.updateMany({ where: { pageId, readThrough: { gt: target } }, data: { readThrough: target, failedAt: null } });
    }
    if (page.retryAt && page.retryAt > now) {
      // also when a person presses the button: a call now would only make Meta's wait longer
      totals.waiting += 1;
      if (run.byHand) totals.warnings.push(`${asset.name}: Meta’s call limit was reached — read again in ${inWords(page.retryAt.getTime() - now.getTime())}`);
      return;
    }
    let held: string | null = null; // asked for only when there is something to read
    const token = async () => (held ??= await this.pageToken(run.sys, pageId));

    if (run.byHand || listIsDue(page, now)) {
      const listed = await this.listForms(await token(), pageId, !!page.listedAt, now);
      if (listed) {
        if (isCallLimit(listed.code)) { await this.refused(asset, page.refusals, listed, run); return; }
        totals.warnings.push(`${asset.name}: forms not read — ${listed.message}`);
        await this.prisma.metaLeadPage.update({ where: { pageId }, data: { error: listed.message.slice(0, 500) } });
        return;
      }
    }

    const forms = await this.prisma.metaLeadForm.findMany({ where: { pageId, listed: true } });
    const { pick, left } = formsToRead(forms, now, { limit: run.back ? null : FORMS_PER_RUN, byHand: run.byHand });
    totals.left += left;
    const failures: string[] = [];
    for (const [i, form] of pick.entries()) {
      const r = await this.readForm(await token(), form, page, run);
      if (!r) continue;
      if (isCallLimit(r.code)) { // stop here: every further call to this Page is refused and lengthens the wait
        totals.left += pick.length - i;
        await this.refused(asset, page.refusals, r, run);
        return;
      }
      failures.push(`${form.name ?? form.formId}: ${r.message}`);
    }
    if (failures.length) totals.warnings.push(`${asset.name}: ${failures.length} form(s) not read — ${failures[0]}`);
    if (page.refusals || page.retryAt || page.error) {
      await this.prisma.metaLeadPage.update({ where: { pageId }, data: { refusals: 0, retryAt: null, error: null } });
    }
  }

  /** Meta refused for too many calls: leave the Page alone, longer each time in a row. */
  private async refused(asset: { metaId: string; name: string }, before: number, e: ReadError, run: Run) {
    const wait = waitAfterRefusal(before, e.waitMinutes);
    run.totals.waiting += 1;
    run.totals.warnings.push(`${asset.name}: Meta’s call limit was reached — read again in ${inWords(wait)} (${e.message})`);
    await this.prisma.metaLeadPage.update({
      where: { pageId: asset.metaId },
      data: { refusals: before + 1, retryAt: new Date(Date.now() + wait), error: e.message.slice(0, 500) },
    });
  }

  /** The Page's forms into `meta_lead_forms`. Returns Meta's error, or null when they were listed. */
  private async listForms(token: string, pageId: string, listedBefore: boolean, now: Date): Promise<ReadError | null> {
    const path = `/${pageId}/leadgen_forms`;
    let r = await this.conn.readAll(token, path, { fields: LIST_FIELDS, limit: '100' }).catch(() => null);
    // the age and the lead count only help to choose; refused or too slow with them, the list is read
    // without, and the rotation still reads every form
    if (!r || (!r.ok && !isCallLimit(r.error.code))) r = await this.conn.readAll(token, path, { fields: 'id,name,status', limit: '100' });
    if (!r.ok) return r.error;

    const known = new Map((await this.prisma.metaLeadForm.findMany({ where: { pageId } })).map((f) => [f.formId, f]));
    const seen = new Set<string>();
    const added = [];
    for (const row of r.rows) {
      const formId = String(row.id ?? '');
      if (!/^\d+$/.test(formId) || seen.has(formId)) continue;
      seen.add(formId);
      const f = known.get(formId);
      const latest = {
        name: typeof row.name === 'string' ? row.name : null,
        status: typeof row.status === 'string' ? row.status : null,
        leadsCount: typeof row.leads_count === 'number' ? row.leads_count : f?.leadsCount ?? null,
        listed: true,
      };
      if (!f) {
        // without Meta's date, a form that was not in the last listing was made since
        added.push({ formId, pageId, ...latest, metaCreatedAt: dateOf(row.created_time) ?? (listedBefore ? now : null), firstSeenAt: now });
      } else if (f.name !== latest.name || f.status !== latest.status || f.leadsCount !== latest.leadsCount || !f.listed) {
        await this.prisma.metaLeadForm.update({ where: { formId }, data: latest });
      }
    }
    if (added.length) await this.prisma.metaLeadForm.createMany({ data: added, skipDuplicates: true });
    const gone = r.more ? [] : [...known.values()].filter((f) => f.listed && !seen.has(f.formId)).map((f) => f.formId);
    if (gone.length) await this.prisma.metaLeadForm.updateMany({ where: { formId: { in: gone } }, data: { listed: false } });
    await this.prisma.metaLeadPage.update({ where: { pageId }, data: { listedAt: now } });
    return null;
  }

  /**
   * One form, from its mark on. The mark moves only after its leads were taken in, and only as far as
   * the first one that was not. Returns Meta's error, or null when the form was read.
   */
  private async readForm(token: string, form: MetaLeadForm, page: { pageId: string; readFrom: Date }, run: Run): Promise<ReadError | null> {
    const { totals } = run;
    const { formId } = form;
    const at = new Date();
    const since = readSince(form, page, at);
    const failed = (message: string) => this.prisma.metaLeadForm.update({ where: { formId }, data: { failedAt: at, error: message.slice(0, 500) } });
    const leads = await this.conn.readAll(token, `/${formId}/leads`, {
      fields: LEAD_FIELDS.join(','), limit: '100',
      filtering: JSON.stringify([{ field: 'time_created', operator: 'GREATER_THAN', value: Math.floor(since.getTime() / 1000) }]),
    }, MAX_LEAD_PAGES).catch(async (e) => { await failed((e as Error).message); throw e; }); // marked, so the next run starts with another form

    const mark = form.readThrough ?? page.readFrom;
    let lastLeadAt = form.lastLeadAt;
    let through = at;
    for (const lead of leads.rows as unknown as MetaLead[]) { // also those that came before an error on a later page
      totals.read += 1;
      const made = dateOf(lead.created_time);
      if (made && (!lastLeadAt || made > lastLeadAt)) lastLeadAt = made;
      const r = await this.ingest(lead, { pageId: page.pageId, formName: form.name }, 'poll', await run.index());
      if (r === 'new') totals.created += 1;
      else if (r === 'link_email' || r === 'link_phone') totals.linked += 1;
      else if (r === 'possible_duplicate') { totals.created += 1; totals.duplicates += 1; }
      else if (r === 'already_imported') totals.already += 1;
      else if (r === 'error') totals.errors += 1;
      if (r === 'error' || r === 'pending') { // not taken in (yet): the next read must see it again
        const again = made ?? mark;
        if (again < through) through = again;
      }
    }
    if (!leads.ok) {
      if (!isCallLimit(leads.error.code)) await failed(leads.error.message);
      return leads.error;
    }
    if (leads.more) { // the mark stays, and the form counts as not read, so the Meta Leads page says so
      const message = `more leads than one read takes (${leads.rows.length})`;
      await failed(message);
      return { code: null, message };
    }
    totals.forms += 1;
    // only if the mark is still the one this read started from: an administrator may have moved it back
    await this.prisma.metaLeadForm.updateMany({
      where: { formId, readThrough: form.readThrough },
      data: { readThrough: through, readAt: at, leadsCountRead: form.leadsCount, lastLeadAt, failedAt: null, error: null },
    });
    return null;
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
      if (!lead.ok) { this.logger.warn(`Meta leads: webhook lead not read — ${lead.error.message}; the scheduled read will try again`); continue; }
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
    if (seen?.outcome === 'pending' && seen.createdAt >= stale) return 'pending'; // the other path has it, or died with it just now
    if (seen && seen.outcome !== 'error' && seen.outcome !== 'pending') return 'skipped';
    try {
      if (seen) {
        const n = await this.prisma.metaLeadEvent.updateMany({
          where: { leadgenId: lead.id, OR: [{ outcome: 'error' }, { outcome: 'pending', createdAt: { lt: stale } }] },
          data: { outcome: 'pending', error: null, createdAt: new Date() },
        });
        if (!n.count) return 'pending';
      } else {
        await this.prisma.metaLeadEvent.create({ data: { leadgenId: lead.id, ...base, outcome: 'pending' } });
      }
    } catch {
      return 'pending'; // the other path claimed it a moment ago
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
        // Zoho fills phone and email from fixed fields only, so its customer often has neither while the
        // form has both (Nina, 2026-12-12). The BLANK ones are filled from the form, as a joined
        // customer's are below; a value already there is never overwritten.
        const existing = await this.prisma.customerLead.findUnique({ where: { id: known }, select: { email: true, phone: true } });
        const fill = existing ? blanksFromLead(existing, contact) : {};
        if (Object.keys(fill).length) await this.prisma.customerLead.update({ where: { id: known }, data: fill });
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
      // a new online lead, its answers saved: the online-lead rules may give it a seller (2026-12-10)
      void this.arrival?.arrived([row.id]);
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

  /** Is each enabled Page being read, for the Meta Leads page. Before this, a refusal was only in the server log. */
  private async reading() {
    const assets = await this.enabledPages();
    const ids = assets.map((a) => a.metaId);
    const now = new Date();
    const [pages, forms, token] = await Promise.all([
      this.prisma.metaLeadPage.findMany({ where: { pageId: { in: ids } } }),
      this.prisma.metaLeadForm.findMany({ where: { pageId: { in: ids }, listed: true } }),
      this.conn.systemToken(),
    ]);
    return {
      reading: this.disabled ? 'off' as const : token ? 'on' as const : 'not_connected' as const,
      pages: assets
        .map((a) => ({ id: a.metaId, name: a.name, ...pageHealth(pages.find((p) => p.pageId === a.metaId) ?? null, forms.filter((f) => f.pageId === a.metaId), now) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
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
      ...(await this.reading()),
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
