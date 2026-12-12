import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { auditChanges, recordAudit } from '../audit/audit-record';
import { readAppSetting, writeAppSetting } from '../common/app-settings';
import { respondIoHidden } from '../common/feature-flags';
import { SELLING_POSITIONS } from '../common/positions';
import type { RequestUser } from '../common/current-user.decorator';
import { CLOSED_LEAD_STATES, isClosedLeadStatus } from '../customer-lead/lead-status';
import { OnlineSaleService } from './online-sale.service';
import { ONLINE_BASE, UNASSIGNED } from './online-sale.rules';
import { ARRIVED_SQL, ONLINE_SQL, Params, onlineOriginOf, queueFilters, queueSql, readCounts, utc } from './online-queue.rules';
import { queueContext } from './contact-kind';
import { OnlineArrival } from './online-arrival';
import {
  DEFAULT_RULES, GROUPS, GROUP_KEYS, LOAD_DAYS, canManageRules, cleanRules, detectGroup, groupLabel, onlyOneCalled, plan, readRules, ruleName,
  type GroupKey, type LeadEvidence, type LeadRules, type Person,
} from './lead-rules.rules';

/** The key of the rules in app_settings, and the record type their changes have in History. */
export const RULES_KEY = 'online_lead_rules';
export const RULES_ENTITY = 'online_lead_rules';
/** The rules are read for every new lead; a save clears this at once (one instance serves the app). */
const CACHE_MS = 30_000;
/** More than are waiting today (1,061 on 10 Dec 2026); the page says when there are more. */
const PROPOSE_MAX = 2000;
/** One apply at a time; the page sends a long proposal in parts of this size or less. */
const APPLY_MAX = 500;
/** How many of the customer's first messages are read for the language. */
const FIRST_WORDS = 3;
/** Shown already chosen for the Russian-speaking group before the rules are first saved (the manager's words). */
const SUGGESTED_RUSSIAN = 'Osman';

interface Stored { rules: LeadRules; saved: boolean; version: string; updatedAt: Date | null; updatedById: string | null }
type Eligible = Person & { position: string; nickname: string | null };

/**
 * The online-lead rules (2026-12-10; the rules themselves are lead-rules.rules.ts): the managers' page,
 * the proposal for the leads still without a seller, and the rules on arrival.
 *
 * Every lead the rules give goes through OnlineSaleService.handOver, the path Assign uses: the
 * customer's own update (its deals follow, the `assign` entry is written, with the rule's mark), and
 * one message to each seller. Nothing here writes a seller in any other way.
 *
 *   Off (the default)        nothing happens; the page shows the rules and nothing else
 *   Propose only             a manager sees whom each waiting lead would go to, unticks, and applies
 *   Automatic on arrival     every new online lead without a seller is given when it arrives
 *                            (OnlineArrival: every intake calls it), and proposals still work
 */
@Injectable()
export class OnlineLeadRulesService implements OnModuleInit {
  private readonly logger = new Logger(OnlineLeadRulesService.name);
  private cache: { at: number; stored: Stored } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly online: OnlineSaleService,
    private readonly audit: AuditService,
    @Optional() private readonly arrival?: OnlineArrival,
  ) {}

  onModuleInit() {
    this.arrival?.handle((ids) => this.onArrived(ids));
  }

  // ─── the settings ─────────────────────────────────────────────────────────────────────────

  /** The rules as saved, or the defaults; `fresh` skips the cache (a manager acting on what they see). */
  async stored(fresh = false): Promise<Stored> {
    if (!fresh && this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache.stored;
    const row = await readAppSetting(this.prisma, RULES_KEY);
    const stored: Stored = row
      ? { rules: readRules(row.value), saved: true, version: row.updatedAt.toISOString(), updatedAt: row.updatedAt, updatedById: row.updatedById }
      : { rules: DEFAULT_RULES, saved: false, version: 'default', updatedAt: null, updatedById: null };
    this.cache = { at: Date.now(), stored };
    return stored;
  }

  /** Everybody who may be given an online lead: active, Sales, Closer or Online Sale (what Assign accepts), with a login that works. */
  async people(): Promise<Eligible[]> {
    const rows = await this.prisma.employee.findMany({
      where: { isActive: true, position: { in: [...SELLING_POSITIONS] as never }, userId: { not: null }, user: { isActive: true } },
      select: { id: true, name: true, nickname: true, position: true },
      orderBy: { name: 'asc' },
    });
    return rows.map((e) => ({ id: e.id, name: e.name, nickname: e.nickname ?? null, position: String(e.position) }));
  }

  /**
   * The rules page. Before the first save the team is everybody who may be given leads today (the people
   * Assign offers who have a login), and the Russian-speaking group shows the one person called Osman if
   * there is exactly one: both are shown as suggestions and are nothing until a manager saves.
   */
  async rulesFor(user: RequestUser) {
    await this.online.viewer(user);
    const [s, people] = await Promise.all([this.stored(true), this.people()]);
    const suggestedRussian = s.saved ? null : onlyOneCalled(people, SUGGESTED_RUSSIAN);
    const rules: LeadRules = s.saved ? s.rules : {
      ...DEFAULT_RULES, team: people.map((p) => p.id), targets: { ...DEFAULT_RULES.targets, russian: suggestedRussian },
    };
    // people the saved rules name who cannot be given leads now: shown by name so they can be taken out
    const named = [...new Set([...rules.team, ...GROUP_KEYS.map((k) => rules.targets[k])].filter((x): x is string => !!x))];
    const eligible = new Set(people.map((p) => p.id));
    const away = named.filter((id) => !eligible.has(id));
    const [awayRows, by] = await Promise.all([
      away.length ? this.prisma.employee.findMany({ where: { id: { in: away } }, select: { id: true, name: true, isActive: true } }) : [],
      s.updatedById ? this.prisma.user.findUnique({ where: { id: s.updatedById }, select: { name: true } }) : null,
    ]);
    return {
      rules, saved: s.saved, version: s.version, updatedAt: s.updatedAt, updatedBy: by?.name ?? null,
      canEdit: canManageRules(user),
      people: people.map(({ id, name, position }) => ({ id, name, position })),
      unavailable: away.map((id) => {
        const e = awayRows.find((r) => r.id === id);
        return { id, name: e?.name ?? null, why: !e ? 'No longer an employee' : e.isActive ? 'Cannot be given leads (no login, or not Sales, Closer or Online Sale)' : 'Has left' };
      }),
      suggested: s.saved ? [] : ['team', ...(suggestedRussian ? ['russian'] : [])],
      groups: GROUPS, loadDays: LOAD_DAYS,
    };
  }

  async save(user: RequestUser, body: { mode?: unknown; team?: unknown; targets?: unknown; version?: unknown }) {
    await this.online.viewer(user);
    if (!canManageRules(user)) throw new ForbiddenException('Only managers can change the online-lead rules');
    const before = await this.stored(true);
    if (String(body?.version ?? '') !== before.version) {
      throw new ConflictException('Somebody changed the rules since you opened them. Close and open them again to see what they saved.');
    }
    const people = await this.people();
    const clean = cleanRules(body, new Set(people.map((p) => p.id)));
    if ('error' in clean) throw new BadRequestException(clean.error);
    const at = await writeAppSetting(this.prisma, RULES_KEY, clean.rules, user.id);
    this.cache = null;

    // History says what changed in words: the people by name, a group without a person as "shared"
    const names = new Map(people.map((p) => [p.id, p.name]));
    const words = (r: LeadRules) => ({
      mode: r.mode, team: r.team.map((id) => names.get(id) ?? id).sort().join(', '),
      ...Object.fromEntries(GROUP_KEYS.map((k) => [k, r.targets[k] ? names.get(r.targets[k]!) ?? r.targets[k] : 'shared across the team'])),
    });
    const after = words(clean.rules);
    recordAudit(this.audit, user.id, 'update', RULES_ENTITY, RULES_KEY, {
      ...auditChanges(before.saved ? words(before.rules) : null, after, undefined, { name: 'Online lead rules' }),
      // the team can be longer than History copies; its size always fits
      teamSize: clean.rules.team.length,
    });
    return { saved: true, version: at.toISOString(), rules: clean.rules };
  }

  // ─── the evidence ─────────────────────────────────────────────────────────────────────────

  /** Online leads each person holds now that arrived in the last 30 days: the fair share counts these. */
  private async load(ids: string[], now: Date): Promise<Map<string, number>> {
    if (!ids.length) return new Map();
    const q = loadSql(ids, new Date(now.getTime() - LOAD_DAYS * 86_400_000));
    const rows = await this.prisma.$queryRawUnsafe<{ employee_id: string; n: number }[]>(q.sql, ...q.params);
    return new Map(rows.map((r) => [r.employee_id, Number(r.n)]));
  }

  private async evidence(leads: { id: string; name: string; nationality: string | null; phone: string | null; mobile: string | null }[]): Promise<Map<string, LeadEvidence>> {
    const words = new Map<string, string[]>();
    if (leads.length) {
      const q = firstWordsSql(leads.map((l) => l.id), !respondIoHidden());
      for (const r of await this.prisma.$queryRawUnsafe<{ lead_id: string; text: string | null }[]>(q.sql, ...q.params)) {
        words.set(r.lead_id, [...(words.get(r.lead_id) ?? []), r.text ?? '']);
      }
    }
    return new Map(leads.map((l) => [l.id, { nationality: l.nationality, phones: [l.phone, l.mobile], name: l.name, words: words.get(l.id) ?? [] }]));
  }

  // ─── the proposal ─────────────────────────────────────────────────────────────────────────

  private async mayGive(user: RequestUser) {
    const me = await this.online.viewer(user);
    if (!canManageRules(user)) throw new ForbiddenException('Only managers can give leads by the online rules');
    const s = await this.stored(true);
    if (s.rules.mode === 'off') throw new BadRequestException('The online rules are off. Choose Propose only or Automatic on arrival in Rules, and save, first.');
    return { me, s };
  }

  /**
   * Whom each lead of "No seller yet" would go to, oldest first, as the tab lists them (the same
   * statement). A closed lead is left out: it waits for nobody. Nothing is written.
   */
  async proposal(user: RequestUser, q: { kind?: string }) {
    const { s } = await this.mayGive(user);
    const now = new Date();
    const kind = q?.kind === 'message' ? 'message' : 'lead';
    const ctx = await queueContext(this.prisma, null, now);
    const { sql, params } = queueSql({ ...queueFilters({ kind, view: 'unassigned', sort: 'oldest' }), pageSize: PROPOSE_MAX }, ctx);
    const [found] = await this.prisma.$queryRawUnsafe<{ counts: unknown; ids: string[] }[]>(sql, ...params);
    const ids = found?.ids ?? [];
    const waiting = readCounts(found?.counts)[kind].unassigned;
    const rows = ids.length ? await this.prisma.customerLead.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, nationality: true, phone: true, mobile: true, status: true, createdAt: true, originalCreatedAt: true, dataSource: true, onlineChannel: true },
    }) : [];
    const place = new Map(ids.map((id, i) => [id, i]));
    const open = rows.filter((r) => !isClosedLeadStatus(r.status)).sort((a, b) => place.get(a.id)! - place.get(b.id)!);

    const people = await this.people();
    const byId = new Map(people.map((p) => [p.id, p]));
    const load = await this.load(involved(s.rules), now);
    const evidence = await this.evidence(open);
    const planned = plan(open.map((l) => ({ id: l.id, evidence: evidence.get(l.id)! })), s.rules, byId, load);
    const lead = new Map(open.map((l) => [l.id, l]));
    return {
      version: s.version, mode: s.rules.mode, kind, waiting, closed: rows.length - open.length, capped: waiting > ids.length, loadDays: LOAD_DAYS,
      rows: planned.map((p) => {
        const l = lead.get(p.leadId)!;
        return {
          id: l.id, name: l.name, arrivedAt: l.originalCreatedAt ?? l.createdAt, origin: onlineOriginOf(l.dataSource, l.onlineChannel, ctx.showRespondIo),
          group: p.group, groupLabel: groupLabel(p.group), why: p.why, shared: p.shared, note: p.note,
          employeeId: p.employeeId, employeeName: p.employeeId ? byId.get(p.employeeId)?.name ?? null : null, rule: ruleName(p),
        };
      }),
      // what each person already had, so the page can show the share is fair
      load: [...new Set(involved(s.rules))].filter((id) => byId.has(id)).map((id) => ({ id, name: byId.get(id)!.name, before: load.get(id) ?? 0 })),
    };
  }

  /**
   * Give what the manager kept of a proposal. Only the lead and the person are taken from the page;
   * everything else is decided again here, against the leads as they are now:
   *   - a lead somebody gave a seller since, or closed, or that is not online, is left alone;
   *   - the person must still be one who may be given leads, and still be the rules' answer for the
   *     lead's group: its own person, or (shared) anybody in the team. A lead whose evidence changed
   *     since (a first message came in) is left for a new proposal.
   */
  async apply(user: RequestUser, body: { version?: unknown; rows?: unknown }) {
    const { me, s } = await this.mayGive(user);
    if (String(body?.version ?? '') !== s.version) throw new ConflictException('The rules were changed since this proposal was made. Make the proposal again.');
    const asked = Array.isArray(body?.rows) ? body.rows : [];
    const pairs = new Map<string, string>();
    for (const r of asked) {
      const leadId = typeof r?.leadId === 'string' ? r.leadId : '';
      const employeeId = typeof r?.employeeId === 'string' ? r.employeeId : '';
      if (leadId && employeeId && !pairs.has(leadId)) pairs.set(leadId, employeeId);
    }
    if (!pairs.size) throw new BadRequestException('Choose at least one lead');
    if (pairs.size > APPLY_MAX) throw new BadRequestException(`At most ${APPLY_MAX} leads at a time`);

    const leads = await this.prisma.customerLead.findMany({
      where: { id: { in: [...pairs.keys()] }, ...ONLINE_BASE, ...UNASSIGNED, NOT: { status: { in: [...CLOSED_LEAD_STATES] } } },
      select: { id: true, name: true, ownerIds: true, nationality: true, phone: true, mobile: true },
    });
    const people = new Map((await this.people()).map((p) => [p.id, p]));
    const evidence = await this.evidence(leads);
    const given = await this.give(user, leads.map((l) => ({ lead: l, employeeId: pairs.get(l.id)! })), evidence, s.rules, people,
      `Given by the online rules, applied by ${me.name ?? user.name ?? 'a manager'}`);
    return { ...given, taken: pairs.size - leads.length };
  }

  /**
   * Hand each lead to its person through Assign's path, with the rule's mark; one message per person.
   * A pair the rules would not make now is counted in `changed` and left.
   */
  private async give(
    user: RequestUser | null,
    pairs: { lead: { id: string; name: string; ownerIds: string[] }; employeeId: string }[],
    evidence: Map<string, LeadEvidence>, rules: LeadRules, people: Map<string, Eligible>, by: string,
  ) {
    const team = new Set(rules.team);
    const mark = new Map<string, { name: string; reason: string }>();
    const toPerson = new Map<string, typeof pairs[number]['lead'][]>();
    let changed = 0;
    for (const { lead, employeeId } of pairs) {
      const d = detectGroup(evidence.get(lead.id) ?? {});
      const target = rules.targets[d.group];
      const own = !!target && target === employeeId && people.has(target);
      const shared = (!target || !people.has(target)) && team.has(employeeId);
      if (!people.has(employeeId) || (!own && !shared)) { changed++; continue; }
      mark.set(lead.id, { name: ruleName({ group: d.group, shared: !own }), reason: d.why });
      toPerson.set(employeeId, [...(toPerson.get(employeeId) ?? []), lead]);
    }
    const sellers = toPerson.size ? await this.prisma.employee.findMany({ where: { id: { in: [...toPerson.keys()] } }, select: { id: true, name: true, userId: true } }) : [];
    const out: { id: string; name: string; assigned: number; told: boolean }[] = [];
    for (const seller of sellers) {
      // each lead with its own rule, and one message to the person for all of them
      const r = await this.online.handOver(user, toPerson.get(seller.id) ?? [], seller, { by, ruleOf: (id) => mark.get(id) ?? null });
      out.push({ id: seller.id, name: seller.name, assigned: r.assigned, told: r.told });
    }
    return { assigned: out.reduce((a, o) => a + o.assigned, 0), changed, bySeller: out.sort((a, b) => a.name.localeCompare(b.name)) };
  }

  // ─── on arrival ───────────────────────────────────────────────────────────────────────────

  /**
   * New online customers (OnlineArrival). Only with the rules on Automatic, and only a lead that is
   * really new — it got the 1-hour target, which a record read back from history does not — still
   * without a seller and not closed. A lead that came with a seller (Zoho's owner, respond.io's
   * assignee) is never touched.
   */
  async onArrived(ids: string[]) {
    // a new instance still making its tables: the rules cannot be read yet, and the lead waits for a person
    if (this.prisma.migrationsDone === false || !ids.length) return { given: 0 };
    const s = await this.stored();
    if (s.rules.mode !== 'auto') return { given: 0 };
    const leads = await this.prisma.customerLead.findMany({
      where: { id: { in: ids }, ...ONLINE_BASE, ...UNASSIGNED, responseDueAt: { not: null }, NOT: { status: { in: [...CLOSED_LEAD_STATES] } } },
      select: { id: true, name: true, ownerIds: true, nationality: true, phone: true, mobile: true, createdAt: true, originalCreatedAt: true },
    });
    if (!leads.length) return { given: 0 };
    leads.sort((a, b) => (a.originalCreatedAt ?? a.createdAt).getTime() - (b.originalCreatedAt ?? b.createdAt).getTime() || (a.id < b.id ? -1 : 1));
    const people = new Map((await this.people()).map((p) => [p.id, p]));
    const [load, evidence] = await Promise.all([this.load(involved(s.rules), new Date()), this.evidence(leads)]);
    const planned = plan(leads.map((l) => ({ id: l.id, evidence: evidence.get(l.id)! })), s.rules, people, load);
    const byId = new Map(leads.map((l) => [l.id, l]));
    const r = await this.give(null, planned.filter((p) => p.employeeId).map((p) => ({ lead: byId.get(p.leadId)!, employeeId: p.employeeId! })),
      evidence, s.rules, people, 'Given by the online rules');
    const nobody = planned.length - planned.filter((p) => p.employeeId).length;
    this.logger.log(`Online rules: ${r.assigned} new online lead(s) given${r.bySeller.length ? ` (${r.bySeller.map((b) => `${b.name} ${b.assigned}`).join(', ')})` : ''}${nobody ? `; ${nobody} had nobody to go to` : ''}`);
    return { given: r.assigned };
  }
}

/** Everybody the rules may give a lead to: the team and each group's own person. */
const involved = (r: LeadRules): string[] => [...new Set([...r.team, ...GROUP_KEYS.map((k) => r.targets[k]).filter((x): x is string => !!x)])];

/** Online leads each of these people holds now that arrived on or after `since`, in one statement. */
export function loadSql(employeeIds: string[], since: Date): { sql: string; params: unknown[] } {
  const p = new Params();
  const sql = `SELECT o.id AS employee_id, count(*)::int AS n
  FROM "customer_leads" l CROSS JOIN LATERAL unnest(l."owner_ids") AS o(id)
  WHERE ${ONLINE_SQL} AND o.id = ANY (${p.add(employeeIds)}::text[]) AND ${ARRIVED_SQL} >= ${p.time(since)}
  GROUP BY o.id`;
  return { sql, params: p.values };
}

/**
 * What each customer wrote first, oldest first, at most three texts each, in one statement: their
 * WhatsApp messages, their Facebook / Instagram / LINE messages (Unified Inbox), their respond.io
 * messages (while respond.io is shown) and the answers of the Meta lead form they filled.
 */
export function firstWordsSql(ids: string[], showRespondIo: boolean): { sql: string; params: unknown[] } {
  const p = new Params();
  const $ids = `${p.add(ids)}::text[]`;
  const answers = `CASE WHEN jsonb_typeof(r."data"->'answers') = 'object' THEN r."data"->'answers' ELSE '{}'::jsonb END`;
  const parts = [
    `SELECT w."customer_lead_id" AS lead_id, ${utc('w."sent_at"')} AS at, w."text" AS text
      FROM "wa_messages" w WHERE w."customer_lead_id" = ANY (${$ids}) AND w."direction" = 'in'`,
    `SELECT c."customer_lead_id", ${utc('m."sent_at"')}, m."text"
      FROM "inbox_messages" m JOIN "inbox_conversations" c ON c."id" = m."conversation_id"
      WHERE c."customer_lead_id" = ANY (${$ids}) AND m."direction" = 'in'`,
    `SELECT r."customer_lead_id", r."created_at", (SELECT string_agg(a.value, E'\\n') FROM jsonb_each_text(${answers}) a)
      FROM "customer_records" r WHERE r."customer_lead_id" = ANY (${$ids}) AND r."kind" = 'meta_lead'`,
  ];
  if (showRespondIo) {
    parts.push(`SELECT k."customer_lead_id", m."sent_at", m."text"
      FROM "respondio_contact_links" k JOIN "respondio_messages" m ON m."contact_id" = k."respondio_contact_id"
      WHERE k."customer_lead_id" = ANY (${$ids}) AND m."traffic" = 'incoming'`);
  }
  const sql = `SELECT x.lead_id, x.text FROM (
  SELECT e.lead_id, e.text, row_number() OVER (PARTITION BY e.lead_id ORDER BY e.at ASC NULLS LAST, e.text) AS n
  FROM (
  ${parts.join('\n  UNION ALL\n  ')}
  ) e WHERE btrim(COALESCE(e.text, '')) <> ''
) x WHERE x.n <= ${FIRST_WORDS} ORDER BY x.lead_id, x.n`;
  return { sql, params: p.values };
}
