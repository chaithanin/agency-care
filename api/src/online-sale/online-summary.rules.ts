import { BadRequestException } from '@nestjs/common';
import { dayRangeFilter } from '../common/day-range';
import { RESPONDIO_ANSWER_SQL } from '../respondio/respondio-record.rules';
import { MISSED_CALL_STATUSES } from '../manager-report/manager-report.rules';
import { median } from './online-sale.rules';
import { ONLINE_SQL, Params, utc } from './online-queue.rules';

/**
 * The Online Pipeline's Summary report (owner, 2026-12-10: "Summary report" beside the board's own
 * report - leads by source, communications and who made them, time to first entry, viewings and sales
 * appointments, units won, not bought and rented, projects, ad spend, each seller's production, why
 * no appointment was made, and what to do about it). The definitions live here, with no I/O, so every
 * figure on the page can be tested; online-summary.service.ts reads the database with them.
 *
 * Three kinds of figure, and the page says which is which:
 *   - ARRIVED in the period: leads, sources, time to first entry, project interest, why no appointment.
 *     The same leads as Online Leads with the same dates (`sharedConditions`), so a number opens the list
 *     that holds exactly those records.
 *   - HAPPENED in the period: communications, appointments (by their date), deals won or not bought
 *     (by the day the deal moved), ad spend (by Meta's day).
 *   - NOT RECORDED: rental appointments. Nothing in an appointment says it is about renting.
 */

// ─── the period ─────────────────────────────────────────────────────────────────────────────────

export type Grouping = 'day' | 'week' | 'month';
export const GROUPINGS: readonly Grouping[] = ['day', 'week', 'month'];

/** A year and a day: a leap year fits, two years do not (each figure is read over the whole range). */
export const MAX_DAYS = 366;
/** Without dates: the last 30 days, as the Online Dashboard opens. */
const DEFAULT_DAYS = 30;

export interface SummaryPeriod { from: string; to: string; days: number; group: Grouping }

const DAY_MS = 86_400_000;
const ymdPlus = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * The Bangkok days asked for. A date that does not exist, a range that runs backwards (both a 400 from
 * `dayRangeFilter`) or one longer than a year is refused, never shortened in silence.
 */
export function summaryPeriod(q: { from?: unknown; to?: unknown; group?: unknown }, today: string): SummaryPeriod {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const to = text(q.to) || today;
  const from = text(q.from) || ymdPlus(to, -(DEFAULT_DAYS - 1));
  dayRangeFilter(from, to, 'The report period');
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
  if (days > MAX_DAYS) throw new BadRequestException(`Choose at most ${MAX_DAYS} days. ${from} to ${to} is ${days} days.`);
  const asked = text(q.group) as Grouping;
  // what reads best when nobody chose: a bar a day for a month, a bar a week for a quarter
  const group = GROUPINGS.includes(asked) ? asked : days <= 31 ? 'day' : days <= 120 ? 'week' : 'month';
  return { from, to, days, group };
}

/** The bar a Bangkok day belongs to: the day, the Monday its week starts on, or the month (yyyy-mm). */
export function bucketOf(ymd: string, group: Grouping): string {
  if (group === 'day') return ymd;
  if (group === 'month') return ymd.slice(0, 7);
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Every bar from the first day to the last, in order, so a day with nothing still has its bar. */
export function bucketsBetween(from: string, to: string, group: Grouping): string[] {
  const out: string[] = [];
  for (let d = from, n = 0; d <= to && n <= MAX_DAYS; d = ymdPlus(d, 1), n++) {
    const b = bucketOf(d, group);
    if (out[out.length - 1] !== b) out.push(b);
  }
  return out;
}

// ─── appointments ───────────────────────────────────────────────────────────────────────────────

export type AppointmentKind = 'viewing' | 'sales' | 'other';

/**
 * Viewing or sales appointment. NOTHING in the data says so; this is the proposal the page states
 * (2026-12-10) and the one line to change when the owner decides otherwise:
 *   viewing           = a Project Visit (meeting mode `project_visit`), or a visit recorded as a site visit
 *   sales appointment = a meeting at the Marina office or an online meeting
 *   other             = an appointment from the old form, which has no meeting mode
 */
export function appointmentKind(a: { meetingMode?: string | null; visitType?: string | null }): AppointmentKind {
  if (a.meetingMode === 'project_visit' || a.visitType === 'site_visit') return 'viewing';
  if (a.meetingMode === 'marina_office' || a.meetingMode === 'online_meeting') return 'sales';
  return 'other';
}

export type AppointmentState = 'held' | 'open' | 'no_show' | 'cancelled';

/** Held = the customer arrived (checked in or completed); open = booked and not marked yet. */
export function appointmentState(status: string | null | undefined): AppointmentState {
  if (status === 'checked_in' || status === 'completed') return 'held';
  if (status === 'no_show') return 'no_show';
  if (status === 'cancelled') return 'cancelled';
  return 'open';
}

/** An appointment that still stands or took place: everything but a cancelled one. */
export const LIVE_APPOINTMENT_STATES: readonly AppointmentState[] = ['held', 'open', 'no_show'];

// ─── communications ─────────────────────────────────────────────────────────────────────────────

/**
 * How our side communicated. `chat`: a message channel, where one conversation is many messages, so a
 * chat counts ONCE per customer, Bangkok day and channel. A call, a meeting and anything else counts
 * each time.
 */
export const CHANNELS = [
  { key: 'call', label: 'Phone call', chat: false },
  { key: 'meeting', label: 'Meeting or visit', chat: false },
  { key: 'whatsapp', label: 'WhatsApp', chat: true },
  { key: 'line', label: 'LINE', chat: true },
  { key: 'facebook', label: 'Facebook', chat: true },
  { key: 'instagram', label: 'Instagram', chat: true },
  { key: 'tiktok', label: 'TikTok', chat: true },
  { key: 'telegram', label: 'Telegram', chat: true },
  { key: 'webchat', label: 'Website chat', chat: true },
  { key: 'respondio', label: 'respond.io', chat: true },
  { key: 'email', label: 'Email', chat: true },
  { key: 'sms', label: 'SMS', chat: true },
  { key: 'social', label: 'Social (network not named)', chat: true },
  { key: 'other', label: 'Other', chat: false },
] as const;
export type ChannelKey = (typeof CHANNELS)[number]['key'];
export const CHAT_CHANNELS: string[] = CHANNELS.filter((c) => c.chat).map((c) => c.key);

/** Written words for a channel, as people and forms wrote them. `note` is an entry that reached nobody. */
const CHANNEL_WORDS: Record<string, ChannelKey | 'note'> = {
  call: 'call', phone: 'call', 'phone call': 'call', calls: 'call',
  meeting: 'meeting', visit: 'meeting', online_meeting: 'meeting', events: 'meeting',
  whatsapp: 'whatsapp', line: 'line', line_official: 'line',
  facebook: 'facebook', messenger: 'facebook', instagram: 'instagram',
  tiktok: 'tiktok', telegram: 'telegram', webchat: 'webchat',
  respondio: 'respondio', email: 'email', sms: 'sms', social: 'social',
  note: 'note', notes: 'note',
};

/** The channel of a written method, e.g. "Call", "LINE", "customer_visit". */
export function channelKeyOf(raw: string | null | undefined): ChannelKey | 'note' {
  const w = (raw ?? '').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(CHANNEL_WORDS, w)) return CHANNEL_WORDS[w];
  if (w.includes('visit') || w.includes('meeting')) return 'meeting';
  return 'other';
}

/** `channelKeyOf` as SQL, written from the same table so the two cannot drift. */
export function channelSql(expr: string): string {
  const w = `lower(btrim(COALESCE(${expr}, '')))`;
  const whens = Object.entries(CHANNEL_WORDS).map(([word, key]) => `WHEN '${word}' THEN '${key}'`).join(' ');
  return `(CASE ${w} ${whens} ELSE CASE WHEN ${w} LIKE '%visit%' OR ${w} LIKE '%meeting%' THEN 'meeting' ELSE 'other' END END)`;
}

/** Who did it, when only one of the two kinds of id is known. */
export interface Person { userId: string | null; employeeId: string }

interface Window { from?: Date; to?: Date; now: Date }

/**
 * Every entry our side made on a customer, as rows of (lead_id, ch, at, by_user, by_emp, reached), from:
 *   - Contacted (contact log)            a note is an entry that reached nobody (ch = 'note')
 *   - a General Note with its channel    an old note copied in by an import is history, not an entry
 *   - an office visit or online meeting  that has taken place
 *   - a conversation log
 *   - Zoho's calls, meetings and notes   by Zoho's own users, so attributed to nobody here
 *   - a WhatsApp answer                  not one that failed
 *   - a Facebook, Instagram, LINE answer from the Unified Inbox (respond.io's chats are read below)
 *   - the phone Call Log                 a call's stored customer, else the customer whose number ends
 *                                        in the same 8 digits, as the Calls page matches them; a call
 *                                        with an agency is not a customer's; a missed incoming call is
 *                                        the customer's attempt, not ours
 *   - a deal's follow-up with the customer
 *   - an answer sent from respond.io     while respond.io is shown; by nobody here
 * last-contact.ts reads the first six for the list's "last contact"; the last four are new here.
 *
 * `ol` is a CTE of the customers asked about (column `id`) and `lp` of their phone keys (`id`, `k`).
 */
export function entryPartsSql(p: Params, w: Window, showRespondIo: boolean): string {
  const win = (col: string) => [
    w.from ? `${col} >= ${p.time(w.from)}` : '',
    w.to ? `${col} < ${p.time(w.to)}` : '',
    `${col} <= ${p.time(w.now)}`,
  ].filter(Boolean).join(' AND ');
  const inOl = (col: string) => `${col} IN (SELECT ol.id FROM ol)`;
  const zohoAt = utc('COALESCE(z."occurred_at", z."zoho_created_at")');
  const callAt = 'COALESCE(c."started_at", c."created_at")';
  const missed = `${p.add([...MISSED_CALL_STATUSES])}::text[]`;
  const parts = [
    `SELECT r."customer_lead_id" AS lead_id, ${channelSql(`r."data"->>'method'`)} AS ch, r."created_at"::timestamp AS at,
      r."created_by_id"::text AS by_user, NULL::text AS by_emp, COALESCE(r."data"->>'method', '') <> 'note' AS reached
      FROM "customer_records" r WHERE r."kind" = 'contact_log' AND ${inOl('r."customer_lead_id"')} AND ${win('r."created_at"')}`,
    `SELECT r."customer_lead_id", ${channelSql(`r."data"->>'conversationType'`)}, r."created_at", r."created_by_id", NULL, true
      FROM "customer_records" r WHERE r."kind" = 'conversation' AND COALESCE(r."data"->>'imported', '') <> 'true'
        AND ${inOl('r."customer_lead_id"')} AND ${win('r."created_at"')}`,
    `SELECT v."lead_id", 'meeting', v."visit_at", v."sale_id", NULL, true
      FROM "office_visits" v WHERE v."deleted_at" IS NULL AND ${inOl('v."lead_id"')} AND ${win('v."visit_at"')}`,
    `SELECT cl."customer_lead_id", 'other', cl."created_at", cl."author_id", NULL, true
      FROM "conversation_logs" cl WHERE ${inOl('cl."customer_lead_id"')} AND ${win('cl."created_at"')}`,
    `SELECT z."customer_lead_id", CASE z."module" WHEN 'Calls' THEN 'call' WHEN 'Events' THEN 'meeting' ELSE 'note' END, ${zohoAt}, NULL, NULL,
        z."module" <> 'Notes' AND lower(COALESCE(z."kind", '')) <> 'missed'
      FROM "zoho_activities" z WHERE z."module" IN ('Calls', 'Events', 'Notes') AND ${inOl('z."customer_lead_id"')} AND ${win(zohoAt)}`,
    `SELECT wm."customer_lead_id", 'whatsapp', ${utc('wm."sent_at"')}, wm."sent_by_id", NULL, true
      FROM "wa_messages" wm WHERE wm."direction" = 'out' AND COALESCE(wm."status", '') <> 'failed'
        AND ${inOl('wm."customer_lead_id"')} AND ${win(utc('wm."sent_at"'))}`,
    `SELECT ic."customer_lead_id", ${channelSql('ic."channel"')}, ${utc('im."sent_at"')}, im."sent_by_id", NULL, true
      FROM "inbox_messages" im JOIN "inbox_conversations" ic ON ic."id" = im."conversation_id"
      WHERE im."direction" = 'out' AND COALESCE(im."status", '') <> 'failed' AND ic."account_id" NOT LIKE 'respondio:%'
        AND ${inOl('ic."customer_lead_id"')} AND ${win(utc('im."sent_at"'))}`,
    `SELECT DISTINCT ON (c."id") COALESCE(c."lead_id", lp.id), 'call', ${callAt}, NULL, c."employee_id", NOT (c."status" = ANY (${missed}))
      FROM "call_history" c
      LEFT JOIN lp ON c."lead_id" IS NULL AND c."agency_id" IS NULL
        AND lp.k = right(regexp_replace(COALESCE(CASE WHEN c."direction" = 'inbound' THEN c."from_number" ELSE c."to_number" END, ''), '[^0-9]', '', 'g'), 8)
      WHERE (${inOl('c."lead_id"')} OR lp.id IS NOT NULL) AND NOT (c."direction" = 'inbound' AND c."status" = ANY (${missed}))
        AND ${win(callAt)}
      ORDER BY c."id", lp.id`,
    `SELECT b."lead_id", ${channelSql('f."channel"')}, f."created_at", f."by_id", NULL, true
      FROM "deal_follow_ups" f JOIN "bookings" b ON b."id" = f."booking_id"
      WHERE f."with_whom" = 'customer' AND b."deleted_at" IS NULL AND ${inOl('b."lead_id"')} AND ${win('f."created_at"')}`,
  ];
  if (showRespondIo) {
    parts.push(`SELECT k."customer_lead_id", 'respondio', m."sent_at", NULL, NULL, true
      FROM "respondio_contact_links" k JOIN "respondio_messages" m ON m."contact_id" = k."respondio_contact_id"
      WHERE ${RESPONDIO_ANSWER_SQL} AND m."sent_at" IS NOT NULL AND ${inOl('k."customer_lead_id"')} AND ${win('m."sent_at"')}`);
  }
  return parts.map((s) => `(${s})`).join('\n  UNION ALL\n  ');
}

/** The phone keys of the customers in `ol`: the last 8 digits, as the Calls page matches a call. */
const PHONE_KEYS = ['phone', 'mobile'].map((col) => {
  const digits = `regexp_replace(COALESCE(l."${col}", ''), '[^0-9]', '', 'g')`;
  return `SELECT l."id" AS id, right(${digits}, 8) AS k FROM "customer_leads" l WHERE l."id" IN (SELECT ol.id FROM ol) AND length(${digits}) >= 8`;
}).join(' UNION ');

/**
 * Communications that HAPPENED in the period, on online customers of any arrival date, grouped by
 * Bangkok day, channel and person. A chat is one per (customer, day, channel), credited to whoever wrote
 * first that day; with a person asked for, only their own entries are counted.
 */
export function communicationsSql(o: { from: Date; to: Date; now: Date; showRespondIo: boolean; person: Person | null }): { sql: string; params: unknown[] } {
  const p = new Params();
  const parts = entryPartsSql(p, o, o.showRespondIo);
  const chats = `${p.add(CHAT_CHANNELS)}::text[]`;
  const mine = o.person ? ` AND (e.by_user = ${p.add(o.person.userId ?? '')} OR e.by_emp = ${p.add(o.person.employeeId)})` : '';
  const sql = `WITH ol AS MATERIALIZED (SELECT l."id" AS id FROM "customer_leads" l WHERE ${ONLINE_SQL}),
lp AS MATERIALIZED (${PHONE_KEYS}),
e AS (
  ${parts}
),
d AS MATERIALIZED (
  SELECT e.*, to_char(timezone('Asia/Bangkok', timezone('UTC', e.at)), 'YYYY-MM-DD') AS day FROM e
  WHERE e.ch <> 'note' AND e.lead_id IS NOT NULL${mine}
),
x AS MATERIALIZED (
  SELECT c.* FROM (SELECT DISTINCT ON (d.lead_id, d.day, d.ch) d.* FROM d WHERE d.ch = ANY (${chats}) ORDER BY d.lead_id, d.day, d.ch, d.at) c
  UNION ALL
  SELECT d.* FROM d WHERE d.ch <> ALL (${chats})
)
SELECT
  (SELECT COALESCE(json_agg(g), '[]'::json) FROM (
    SELECT x.day, x.ch, x.by_user, x.by_emp, count(*)::int AS n, (count(*) FILTER (WHERE x.reached))::int AS reached FROM x GROUP BY 1, 2, 3, 4) g) AS groups,
  (SELECT COALESCE(json_agg(g), '[]'::json) FROM (SELECT x.by_user, x.by_emp, count(DISTINCT x.lead_id)::int AS leads FROM x GROUP BY 1, 2) g) AS people,
  (SELECT count(DISTINCT x.lead_id)::int FROM x) AS leads`;
  return { sql, params: p.values };
}

/**
 * The first entry anybody made on each of these customers after they arrived (a minute of slack, as
 * markFirstContact allows). Every kind of entry counts, a note and an unanswered call too: the question
 * is how long the customer waited before somebody did something.
 */
export function firstEntrySql(ids: string[], now: Date, showRespondIo: boolean): { sql: string; params: unknown[] } {
  const p = new Params();
  const $ids = `${p.add(ids)}::text[]`;
  const parts = entryPartsSql(p, { now }, showRespondIo);
  const sql = `WITH ol AS MATERIALIZED (SELECT unnest(${$ids}) AS id),
lp AS MATERIALIZED (${PHONE_KEYS}),
e AS (
  ${parts}
)
SELECT e.lead_id, min(e.at) AS first_at
FROM e JOIN "customer_leads" l ON l."id" = e.lead_id
WHERE e.at >= COALESCE(l."original_created_at", l."created_at") - interval '1 minute'
GROUP BY e.lead_id`;
  return { sql, params: p.values };
}

// ─── time to first entry ────────────────────────────────────────────────────────────────────────

/** The first entry: the earlier of the first-answer time the record holds and the first entry found. */
export function firstEntryAt(firstContactedAt: Date | null | undefined, firstRecorded: Date | null | undefined): Date | null {
  const t = [firstContactedAt, firstRecorded].filter((d): d is Date => !!d && Number.isFinite(d.getTime())).map((d) => d.getTime());
  return t.length ? new Date(Math.min(...t)) : null;
}

export const minutesBetween = (from: Date, to: Date): number => Math.max(0, Math.round((to.getTime() - from.getTime()) / 60_000));

export const ENTRY_BANDS = [
  { key: 'm15', label: 'Within 15 min', upTo: 15 },
  { key: 'm60', label: '15 to 60 min', upTo: 60 },
  { key: 'h4', label: '1 to 4 hours', upTo: 240 },
  { key: 'h24', label: '4 to 24 hours', upTo: 1440 },
  { key: 'd3', label: '1 to 3 days', upTo: 4320 },
  { key: 'more', label: 'More than 3 days', upTo: Infinity },
] as const;

export function entryBand(minutes: number): (typeof ENTRY_BANDS)[number]['key'] {
  return ENTRY_BANDS.find((b) => minutes <= b.upTo)!.key;
}

/** Minutes for each lead, null for one nobody has entered anything on yet. */
export function firstEntryStats(minutes: (number | null)[]) {
  const done = minutes.filter((m): m is number => m !== null);
  return {
    leads: minutes.length,
    entered: done.length,
    noEntry: minutes.length - done.length,
    within1h: done.filter((m) => m <= 60).length,
    within24h: done.filter((m) => m <= 1440).length,
    medianMinutes: median(done),
    bands: ENTRY_BANDS.map((b) => ({ key: b.key, label: b.label, count: done.filter((m) => entryBand(m) === b.key).length })),
  };
}

/** Minutes as people say them: 45 min, 3 h 10 min, 6 days. */
export function howLong(min: number | null): string {
  if (min === null) return 'none yet';
  if (min < 60) return `${min} min`;
  if (min < 2880) { const h = Math.floor(min / 60); const m = min % 60; return m ? `${h} h ${m} min` : `${h} h`; }
  return `${Math.round(min / 1440)} days`;
}

// ─── the online pipeline ────────────────────────────────────────────────────────────────────────

/**
 * `pipelineWhere('online', …)` in deals/pipeline.rules.ts, for one deal in hand: no agency, and the
 * deal's own source is online or, without one, its customer's lead type is.
 */
export function isOnlinePipelineDeal(d: { agencyId: string | null; customerSource: string | null; leadId: string | null }, leadIsOnline: (leadId: string) => boolean): boolean {
  if (d.agencyId) return false;
  if (d.customerSource === 'online') return true;
  if (d.customerSource) return false;
  return !!d.leadId && leadIsOnline(d.leadId);
}

// ─── why no appointment ─────────────────────────────────────────────────────────────────────────

/** Where the words came from; `mixed` is the small reasons folded into one line. */
export type ReasonSource = 'appointment' | 'deal' | 'customer' | 'none' | 'mixed';
export const NO_REASON = 'No reason recorded';

/**
 * Nobody records why an appointment was NOT made, so the reason is the nearest thing somebody did write,
 * in this order: why the customer's last appointment was cancelled or missed, why their deal was lost,
 * the objection on the deal, why the customer was closed. Otherwise: no reason recorded.
 */
export function noAppointmentReason(f: {
  appointment?: string | null; dealLost?: string | null; dealObjection?: string | null; customerLost?: string | null;
}): { reason: string; source: ReasonSource } {
  const said = (v: string | null | undefined) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, 160) : null);
  const a = said(f.appointment);
  if (a) return { reason: a, source: 'appointment' };
  const d = said(f.dealLost) ?? said(f.dealObjection);
  if (d) return { reason: d, source: 'deal' };
  const c = said(f.customerLost);
  if (c) return { reason: c, source: 'customer' };
  return { reason: NO_REASON, source: 'none' };
}

/** Free text, so the same words in another case or spacing are one reason; the commonest spelling names it. */
export function groupReasons(rows: { reason: string; source: ReasonSource }[], top = 12): { reason: string; source: ReasonSource; count: number }[] {
  const groups = new Map<string, { spellings: Map<string, number>; source: ReasonSource; count: number }>();
  for (const r of rows) {
    const k = `${r.source}|${r.reason.toLowerCase()}`;
    const g = groups.get(k) ?? { spellings: new Map(), source: r.source, count: 0 };
    g.count++;
    g.spellings.set(r.reason, (g.spellings.get(r.reason) ?? 0) + 1);
    groups.set(k, g);
  }
  const all = [...groups.values()]
    .map((g) => ({ reason: [...g.spellings].sort((a, b) => b[1] - a[1])[0][0], source: g.source, count: g.count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
  // "No reason recorded" is always shown, however small: it is the figure the page asks somebody to fix
  const none = all.filter((g) => g.source === 'none');
  const said = all.filter((g) => g.source !== 'none');
  const kept = said.slice(0, top);
  const rest = said.slice(top).reduce((n, g) => n + g.count, 0);
  return [...kept, ...(rest ? [{ reason: 'Other reasons', source: 'mixed' as ReasonSource, count: rest }] : []), ...none]
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

// ─── projects ───────────────────────────────────────────────────────────────────────────────────

/** The projects a lead is interested in: its own list, else the qualification's, else Zoho's. */
export function projectsOfLead(l: { interestedProjects?: string[] | null; qualProject?: string | null }, zohoProject?: string | null): string[] {
  const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const own = (l.interestedProjects ?? []).map(clean).filter(Boolean);
  const list = own.length ? own : [clean(l.qualProject) || clean(zohoProject)].filter(Boolean);
  const seen = new Set<string>();
  return list.filter((n) => { const k = n.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** Names counted case-insensitively, the first spelling kept, the biggest first. */
export function tally(items: { name: string; n?: number }[]): { name: string; count: number }[] {
  const m = new Map<string, { name: string; count: number }>();
  for (const i of items) {
    const name = i.name.trim();
    if (!name) continue;
    const k = name.toLowerCase();
    const g = m.get(k) ?? { name, count: 0 };
    g.count += i.n ?? 1;
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// ─── what to do about it ────────────────────────────────────────────────────────────────────────

/** The thresholds, named, so the page can say why a suggestion appeared. */
export const SUGGEST = {
  /** The first-answer target Online Sale works to (online-sale.rules.ts RESPONSE_MINUTES). */
  slowEntryMinutes: 60,
  /** Share of leads with nothing entered at all. */
  noEntryShare: 0.1,
  /** Share of leads that still have no seller. */
  noSellerShare: 0.1,
  /** A source or a seller converting at less than this share of the overall rate. */
  weakRateRatio: 0.5,
  /** A campaign taking at least this share of the spend. */
  bigSpendShare: 0.15,
  /** No-shows among appointments whose time has come. */
  noShowShare: 0.2,
  /** Leads without an appointment where nobody wrote why. */
  noReasonShare: 0.5,
  /** Fewer records than this say nothing about a rate. */
  minRecords: 10,
} as const;

export interface SuggestionInput {
  leads: number;
  noSeller: number;
  firstEntry: { leads: number; entered: number; noEntry: number; medianMinutes: number | null };
  sources: { label: string; leads: number; appointment: number }[];
  campaigns: { name: string; spend: number; leads: number; appointments: number }[] | null;
  sellers: { name: string; leads: number; appointments: number }[];
  appointments: { due: number; noShow: number };
  noAppointment: { leads: number; noReason: number };
}

export interface Suggestion { key: string; text: string; figure: string }

const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : '—');

/** Rule-based, from the figures on the page; each names the figure it came from. No AI is asked. */
export function suggestions(i: SuggestionInput): Suggestion[] {
  const out: Suggestion[] = [];
  const fe = i.firstEntry;
  if (fe.medianMinutes !== null && fe.entered >= SUGGEST.minRecords && fe.medianMinutes > SUGGEST.slowEntryMinutes) {
    out.push({
      key: 'slow_entry',
      text: `Half of the leads waited more than ${howLong(fe.medianMinutes)} for anybody to do anything. The target is 1 hour: answer new leads first, before follow-ups, and keep somebody on the No seller yet tab during working hours.`,
      figure: `Time to first entry: median ${howLong(fe.medianMinutes)}`,
    });
  }
  if (fe.leads >= SUGGEST.minRecords && fe.noEntry / fe.leads >= SUGGEST.noEntryShare) {
    out.push({
      key: 'no_entry',
      text: `${fe.noEntry} of ${fe.leads} leads (${pct(fe.noEntry, fe.leads)}) have nothing entered at all: no call, chat, note or meeting. Go through that list and contact them or close them with a reason.`,
      figure: `Time to first entry: ${fe.noEntry} with no entry yet`,
    });
  }
  if (i.leads >= SUGGEST.minRecords && i.noSeller / i.leads >= SUGGEST.noSellerShare) {
    out.push({
      key: 'no_seller',
      text: `${i.noSeller} of ${i.leads} leads (${pct(i.noSeller, i.leads)}) still have no seller. A lead nobody holds is a lead nobody calls: assign them.`,
      figure: `Leads by source: ${i.leads - i.noSeller} with a seller`,
    });
  }
  const totalLeads = i.sources.reduce((n, s) => n + s.leads, 0);
  const overall = totalLeads ? i.sources.reduce((n, s) => n + s.appointment, 0) / totalLeads : 0;
  for (const s of i.sources) {
    if (s.leads < Math.max(SUGGEST.minRecords, totalLeads * 0.1) || !overall) continue;
    if (s.appointment / s.leads < overall * SUGGEST.weakRateRatio) {
      out.push({
        key: `source:${s.label}`,
        text: `Leads from ${s.label} rarely reach an appointment: ${s.appointment} of ${s.leads} (${pct(s.appointment, s.leads)}) against ${Math.round(overall * 100)}% overall. Check what those people asked for and how they are answered, or move effort to the sources that convert.`,
        figure: `Leads by source: ${s.label}`,
      });
    }
  }
  if (i.campaigns?.length) {
    const spend = i.campaigns.reduce((n, c) => n + c.spend, 0);
    const appts = i.campaigns.reduce((n, c) => n + c.appointments, 0);
    const perAppt = appts ? spend / appts : null;
    for (const c of i.campaigns) {
      if (!spend || c.spend / spend < SUGGEST.bigSpendShare) continue;
      const cpa = c.appointments ? c.spend / c.appointments : null;
      if (c.appointments === 0 || (perAppt !== null && cpa !== null && cpa >= perAppt * 2)) {
        out.push({
          key: `campaign:${c.name}`,
          text: `"${c.name}" took ${pct(c.spend, spend)} of the ad spend and brought ${c.leads} leads and ${c.appointments} appointments. Look at its audience and its ad, or move the budget to a campaign that brings appointments.`,
          figure: `Ad spend per campaign: ${c.name}`,
        });
      }
    }
  }
  const teamLeads = i.sellers.reduce((n, s) => n + s.leads, 0);
  const teamRate = teamLeads ? i.sellers.reduce((n, s) => n + s.appointments, 0) / teamLeads : 0;
  const avgLeads = i.sellers.length ? teamLeads / i.sellers.length : 0;
  for (const s of i.sellers) {
    if (!teamRate || s.leads < Math.max(SUGGEST.minRecords, avgLeads)) continue;
    if (s.appointments / s.leads < teamRate * SUGGEST.weakRateRatio) {
      out.push({
        key: `seller:${s.name}`,
        text: `${s.name} holds ${s.leads} leads and booked ${s.appointments} appointments (${pct(s.appointments, s.leads)}, the team ${Math.round(teamRate * 100)}%). Go through their open leads with them, or share some with a seller who has room.`,
        figure: `Production per seller: ${s.name}`,
      });
    }
  }
  if (i.appointments.due >= SUGGEST.minRecords && i.appointments.noShow / i.appointments.due >= SUGGEST.noShowShare) {
    out.push({
      key: 'no_show',
      text: `${i.appointments.noShow} of ${i.appointments.due} appointments whose time came were no-shows (${pct(i.appointments.noShow, i.appointments.due)}). Confirm the day before and again two hours before.`,
      figure: 'Appointments: no-shows',
    });
  }
  if (i.noAppointment.leads >= SUGGEST.minRecords && i.noAppointment.noReason / i.noAppointment.leads >= SUGGEST.noReasonShare) {
    out.push({
      key: 'no_reason',
      text: `For ${i.noAppointment.noReason} of ${i.noAppointment.leads} leads without an appointment nobody wrote why. Ask sellers to record the reason (lost reason on the customer, objection on the deal) so the next report can say what to fix.`,
      figure: `Why no appointment: ${NO_REASON}`,
    });
  }
  return out;
}
