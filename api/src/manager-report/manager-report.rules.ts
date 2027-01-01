/**
 * The Manager Report's own rules (owner, 2026-12-05: "make this new page as manager report ... the
 * day full reporting from each department, sales, agency, marketing ... and option to add target for
 * sales target, agency visit target, call target ... once we set up the target it can calculate for
 * the summary reports").
 *
 * The report counts nothing on its own if another page already counts it: visitors come from the
 * CRM 360 service, agency visits / calls / texts from the Seller Performance split
 * (dashboard/seller-activity-split.ts), rooms sold and cancelled from Mango by the rules of the Mango
 * sales report (integrations/mango-re/mango-sales.rules.ts), the deals on hold from
 * deals/holding-bucket.rules.ts, overdue tasks from task/task-overdue.rules.ts. What is left here is what only this report needs: which
 * month a target belongs to, what a deal's stage change means for "booked / holding / closed /
 * cancelled", and how far a seller is against a target. Pure functions, so a test can load them.
 */
import { bangkokToday } from '../common/day-range';
import { holdingSideOf, type HoldingSide } from '../deals/holding-bucket.rules';
import { MangoSaleRow, bySeller, sellerKeyOf } from '../integrations/mango-re/mango-sales.rules';

/** 'YYYY-MM' of a 'YYYY-MM-DD' day. Targets are monthly, so a range reads the month it ends in. */
export function monthOf(day: string): string {
  return day.slice(0, 7);
}

/** First day of that month, 'YYYY-MM-01'. */
export function monthStartOf(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

/** Last day of that month, 'YYYY-MM-DD'. */
export function monthEndOf(day: string): string {
  return `${day.slice(0, 7)}-${String(daysInMonth(day)).padStart(2, '0')}`;
}

/** Days in the month of a 'YYYY-MM-DD' day. */
export function daysInMonth(day: string): number {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * How much of the month has gone by on `day` (inclusive), 0..1. A target is for the whole month, so
 * on the 10th of a 30-day month a seller at 33% of target is on pace, not behind.
 */
export function monthElapsedShare(day: string): number {
  const d = Number(day.slice(8, 10));
  return Math.min(1, Math.max(0, d / daysInMonth(day)));
}

/**
 * The day a month's target is judged on. The report's last day - or today when the range runs past
 * today, because "This Month" ends on the 31st and judged against that every seller reads as behind
 * on the 6th. A range wholly in a month still ahead keeps its own last day.
 */
export function targetAsOf(to: string, today: string): string {
  return to > today && monthStartOf(to) <= today ? today : to;
}

/** Percent of target, rounded; null when there is no target to measure against. */
export function achievement(actual: number, target: number | null | undefined): number | null {
  if (!target || target <= 0) return null;
  return Math.round((actual / target) * 100);
}

export type TargetPace = 'met' | 'on_track' | 'behind' | 'no_target';

/**
 * Met (100% or more), on track (at or above the share of the month gone by), or behind. Measured
 * against the month gone by on the report's last day, so last month's report reads the whole month.
 */
export function targetPace(actual: number, target: number | null | undefined, asOfDay: string): TargetPace {
  const pct = achievement(actual, target);
  if (pct === null) return 'no_target';
  if (pct >= 100) return 'met';
  return pct >= Math.floor(monthElapsedShare(asOfDay) * 100) ? 'on_track' : 'behind';
}

/**
 * One figure against its target, with what is expected by `asOf` ("see the target meaning here so we
 * can clear what is our expectation", 2026-12-08): 24 visits a month is 6 by the 8th, so 5 is behind.
 */
export function targetFigure(actual: number, target: number | null | undefined, asOf: string) {
  return {
    actual, target: target ?? null, pct: achievement(actual, target), pace: targetPace(actual, target, asOf),
    expected: target ? Math.max(1, Math.round(target * monthElapsedShare(asOf))) : null,
  };
}

/** The month `n` months after `period` ('YYYY-MM'); before it when `n` is negative. */
export function addMonths(period: string, n: number): string {
  return new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 7);
}

/** The `n` months that end with `period` ('YYYY-MM'), oldest first: the months of a target history. */
export function monthsEndingAt(period: string, n: number): string[] {
  const out: string[] = [];
  for (let i = Math.max(1, n) - 1; i >= 0; i--) out.push(addMonths(period, -i));
  return out;
}

/**
 * How a person did against one target over the months of their history (owner, 2026-12-15, #5: "see
 * each person's history and performance"): the finished months that had that target, how many of them
 * it was met, and the average share of it made. A month with no target is not a month missed, and the
 * month still running is not judged until it ends - its share so far is on its own row.
 */
export function targetRecord(months: readonly { finished: boolean; fig: { pct: number | null; pace: TargetPace } }[]) {
  const judged = months.filter((m) => m.finished && m.fig.pct !== null);
  return {
    months: judged.length,
    met: judged.filter((m) => m.fig.pace === 'met').length,
    average: judged.length ? Math.round(judged.reduce((n, m) => n + (m.fig.pct ?? 0), 0) / judged.length) : null,
  };
}

/** The whole sales team, beside the teams of the staff list, as a key of `team_targets`. */
export const ALL_TEAMS = 'all';

/**
 * A team's target: the one set for the team, or the sum of its sellers' own when none is set. A team
 * target is a wish of its own ("set up team target or individual target"), so setting one changes no
 * seller's, and the page says which of the two it shows.
 */
export function teamTarget(set: number | null | undefined, sellers: readonly (number | null | undefined)[]): { target: number | null; from: 'team' | 'sellers' | null } {
  if (set !== null && set !== undefined) return { target: set, from: 'team' };
  const own = sellers.filter((v): v is number => !!v);
  return own.length ? { target: Math.round(own.reduce((n, v) => n + v, 0) * 100) / 100, from: 'sellers' } : { target: null, from: null };
}

/** What a stage change means on this report. */
export type DealMove = 'reservation' | 'holding' | 'closed' | 'cancelled';

/**
 * The move a deal made, from its new stage. Holding / Reservation is decided by the shared bucket
 * rule (the merged stage and its sub status, or a legacy stage), so this report, the Holding page and
 * CRM 360 cannot disagree about which side a deal went to. Won and lost stages come from the deal
 * stage table, which is where a stage is marked won or lost.
 */
export function dealMoveOf(
  newStage: string | null | undefined,
  newSubStatus: string | null | undefined,
  wonKeys: ReadonlySet<string>,
  lostKeys: ReadonlySet<string>,
): DealMove | null {
  if (!newStage) return null;
  if (wonKeys.has(newStage)) return 'closed';
  if (lostKeys.has(newStage)) return 'cancelled';
  const side = holdingSideOf(newStage, newSubStatus);
  if (side === 'reservation') return 'reservation';
  if (side === 'holding' || side === 'unsorted') return 'holding';
  return null;
}

/**
 * One row per deal and move: a deal moved into Holding twice in the week is one deal on hold, not
 * two. The latest change wins, so the row shows when it last happened.
 */
export function latestMovePerDeal<T extends { bookingId: string; move: DealMove; changedAt: Date }>(rows: readonly T[]): T[] {
  const best = new Map<string, T>();
  for (const r of rows) {
    const k = `${r.bookingId}|${r.move}`;
    const had = best.get(k);
    if (!had || r.changedAt.getTime() > had.changedAt.getTime()) best.set(k, r);
  }
  return [...best.values()].sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime());
}

/**
 * Whether a close or a cancellation is still true. A deal closed at 17:42 and cancelled at 17:44 is
 * not a closed deal, and one cancelled by mistake and reopened is not a cancelled one, so both count
 * only while the deal is still at such a stage. Moves into Reservation and Holding are events of the
 * period and stay counted after the deal has gone on.
 */
export function moveStands(
  move: DealMove,
  stageNow: string | null | undefined,
  wonKeys: ReadonlySet<string>,
  lostKeys: ReadonlySet<string>,
): boolean {
  if (move === 'closed') return !!stageNow && wonKeys.has(stageNow);
  if (move === 'cancelled') return !!stageNow && lostKeys.has(stageNow);
  return true;
}

/**
 * Which of our accounts each Mango seller is, by `sellerKeyOf`. Grouped by `bySeller`, as the Mango
 * sales report does, because only the longest spelling of a name carries the nickname our people are
 * recorded under. Built from every Mango row, so a person is the same person in every period.
 */
export function mangoSellerUsers(
  rows: readonly MangoSaleRow[],
  resolve: (name: string | null) => { userId: string | null; userName: string | null },
): Map<string, string> {
  const out = new Map<string, string>();
  for (const g of bySeller([...rows], resolve)) {
    if (g.userId) out.set(sellerKeyOf({ saleName: g.saleName, saleCode: g.saleCode } as MangoSaleRow), g.userId);
  }
  return out;
}

/** A call nobody answered, as the Calls page counts it (web/src/utils/callStats.ts MISSED_STATUSES). */
export const MISSED_CALL_STATUSES: readonly string[] = ['missed', 'rejected', 'failed'];

/** One seller under their face in the Calls section. */
export interface SellerCalls {
  employeeId: string;
  /** Calls made, and the ones of them without a report. */
  calls: number; callsMissing: number;
  /** Texts sent, and the ones of them without a report. */
  texts: number; textsMissing: number;
  /** Calls planned, made or not: the "Calls planned" figure. */
  planned: number;
  /** The phone log: every call, the outgoing ones, the missed and rejected ones. */
  log: number; outbound: number; missed: number;
}
type CallPlan = { people: readonly string[]; reportComplete: boolean };

/**
 * Each seller's calls and texts, for the faces under the Calls figures (2026-12-10: "seller photos with
 * the summary of the activity under each one"). The same plans and phone-log groups the section's own
 * figures count, credited as "By seller" credits a visit: to the seller and to everyone who went along.
 * A seller with nothing in the period is left out; the busiest first.
 */
export function callsBySeller(
  plans: { done: readonly CallPlan[]; texts: readonly CallPlan[]; planned: readonly CallPlan[] },
  log: readonly { employeeId: string | null; direction: string | null; status: string | null; count: number }[],
): SellerCalls[] {
  const by = new Map<string, SellerCalls>();
  const of = (id: string) => {
    let r = by.get(id);
    if (!r) { r = { employeeId: id, calls: 0, callsMissing: 0, texts: 0, textsMissing: 0, planned: 0, log: 0, outbound: 0, missed: 0 }; by.set(id, r); }
    return r;
  };
  for (const p of plans.done) for (const id of new Set(p.people)) { const r = of(id); r.calls++; if (!p.reportComplete) r.callsMissing++; }
  for (const p of plans.texts) for (const id of new Set(p.people)) { const r = of(id); r.texts++; if (!p.reportComplete) r.textsMissing++; }
  for (const p of plans.planned) for (const id of new Set(p.people)) of(id).planned++;
  for (const g of log) {
    if (!g.employeeId) continue; // a call from a phone nobody is linked to is in the total, under nobody's face
    const r = of(g.employeeId);
    r.log += g.count;
    if (g.direction !== 'inbound') r.outbound += g.count;
    if (g.status && MISSED_CALL_STATUSES.includes(g.status)) r.missed += g.count;
  }
  return [...by.values()].sort((a, b) => (b.calls + b.texts) - (a.calls + a.texts) || b.log - a.log || a.employeeId.localeCompare(b.employeeId));
}

/** The period's other work under a seller's face in the Calls section (owner, 2026-12-15, #9). */
export interface SellerWork {
  /** "We visited agency": visits made to an agency's office (work kind visit_agency). */
  visits: number;
  /** "Agency brought customer": a customer who came, with an agency on the record (have_customer). */
  agencyBrought: number;
  /** Rooms sold in Mango, and their value (sold). */
  sold: number; soldValue: number;
  /** Rooms put on hold or reserved (holding). */
  holding: number;
}
type WorkLike = { people: readonly string[]; kinds: readonly string[]; agencyId: string | null; value: number | null };

/**
 * Each seller's calls with the rest of their period beside them (owner, 2026-12-15, #9: "add rows for
 * we visited agency, agency brought customer, sold and holding"). Counted from the work ledger's items,
 * person by person as the sellers' table counts them (work-ledger.rules.ts `byPerson`), so a number here
 * is the number in that table and opens the same records (`GET /manager-report/work`). "Agency brought
 * customer" is the table's Have customer with an agency on the record: a customer who walked in by
 * themselves is not one an agency brought.
 *
 * The callers keep their order. A seller of the report with work and no call is added after them, the
 * busiest first, so a seller who only visited is not missing from the section. `may` is who the reader
 * may see the work of: a colleague who went along on a plan has their calls shown, and their work only
 * when the reader may open it (manager-report.service.ts `reachFor`).
 */
export function withSellerWork(
  rows: readonly SellerCalls[], sellers: readonly string[], items: readonly WorkLike[], may: (employeeId: string) => boolean,
): (SellerCalls & Partial<SellerWork>)[] {
  const ids = new Set([...rows.map((r) => r.employeeId), ...sellers].filter(may));
  const by = new Map<string, SellerWork>();
  for (const id of ids) by.set(id, { visits: 0, agencyBrought: 0, sold: 0, soldValue: 0, holding: 0 });
  for (const i of items) {
    const visit = i.kinds.includes('visit_agency');
    const brought = !!i.agencyId && i.kinds.includes('have_customer');
    const sold = i.kinds.includes('sold');
    const holding = i.kinds.includes('holding');
    if (!visit && !brought && !sold && !holding) continue;
    for (const p of i.people) {
      const w = by.get(p);
      if (!w) continue;
      if (visit) w.visits++;
      if (brought) w.agencyBrought++;
      if (holding) w.holding++;
      if (sold) { w.sold++; w.soldValue = Math.round((w.soldValue + (i.value ?? 0)) * 100) / 100; }
    }
  }
  const busy = (w: SellerWork) => w.visits + w.agencyBrought + w.sold + w.holding;
  const calling = new Set(rows.map((r) => r.employeeId));
  const added = [...new Set(sellers)].filter((id) => !calling.has(id) && by.has(id) && busy(by.get(id)!) > 0)
    .sort((a, b) => busy(by.get(b)!) - busy(by.get(a)!) || a.localeCompare(b))
    .map((employeeId): SellerCalls => ({ employeeId, calls: 0, callsMissing: 0, texts: 0, textsMissing: 0, planned: 0, log: 0, outbound: 0, missed: 0 }));
  return [...rows, ...added].map((r) => ({ ...r, ...(by.get(r.employeeId) ?? {}) }));
}

/**
 * Where the other end of a call came from, for the icon beside it (2026-12-10: "add the lead source,
 * social media icon"). An agency is an agency; a customer is the channel they came on (Facebook, LINE
 * ...), else how they came (online, call, walk-in). Null when nothing says: the page shows "Not
 * recorded" rather than a guess.
 */
export function contactSource(
  call: { agencyId?: string | null },
  lead?: { agencyId?: string | null; leadType?: string | null; onlineChannel?: string | null } | null,
): string | null {
  if (call.agencyId || lead?.agencyId) return 'agency';
  if (!lead) return null;
  return (lead.onlineChannel ?? '').trim().toLowerCase() || (lead.leadType ?? '').trim().toLowerCase() || null;
}

/**
 * What a call or a text was made on, as the seller recorded it ("LINE", "Mobile", or the platform
 * typed under "Others"), lower case for the icon. Null when it was not recorded.
 */
export function platformKey(platform?: string | null, other?: string | null): string | null {
  const p = (platform ?? '').trim();
  if (!p) return null;
  if (p.toLowerCase() === 'others') return (other ?? '').trim().toLowerCase() || 'other';
  return p.toLowerCase();
}

/**
 * The five monthly target topics, in the owner's order and words (2026-12-27: "Please fix target topics
 * and update across program - Agency visits office - Agency visit us - Bring customer - Sale - Call").
 * Each is measured against the work ledger's own kind, so a target and the sellers' table column of the
 * same name read the same number, and the figure opens the same records (`GET /manager-report/work`).
 * Bring customer is the "Have customer" kind (owner, 2026-12-27: "Customers the agency brought").
 */
export const TARGET_TOPICS = [
  { key: 'visits', field: 'visitTarget', kind: 'visit_agency', label: 'Agency visits office' },
  { key: 'visitedUs', field: 'visitedUsTarget', kind: 'agency_visits_us', label: 'Agency visits us' },
  { key: 'customers', field: 'customerTarget', kind: 'have_customer', label: 'Bring customer' },
  { key: 'sales', field: 'salesTarget', kind: 'sold', label: 'Sale' },
  { key: 'calls', field: 'callTarget', kind: 'call_agency', label: 'Call' },
] as const;
export type TargetTopic = (typeof TARGET_TOPICS)[number];
export type TopicKey = TargetTopic['key'];
export type TopicField = TargetTopic['field'];
/** The five target columns, as a team's or a seller's month holds them. */
export const TOPIC_FIELDS: readonly TopicField[] = TARGET_TOPICS.map((t) => t.field);
/** A month's targets as read: any of the five, null or missing when not set. */
export type TopicTargets = Partial<Record<TopicField, number | null>>;

/** A topic's target as one figure reads it; `from` says, for a team, whose number it is (teamTarget). */
export type PickedTarget = { target: number | null | undefined; from?: 'team' | 'sellers' | null };
export type TopicFigure = ReturnType<typeof targetFigure> & { targetFrom?: 'team' | 'sellers' | null };

/**
 * The five figures of a month: what was made against its target. Sales is the value sold (and its
 * units); the others count the topic's ledger kind. `targetOf` gives a topic's target, so a team can
 * pass its own or the sum of its sellers' (and say which).
 */
export function topicFigures(
  counts: Readonly<Record<string, number>>, soldValue: number, asOf: string, targetOf: (field: TopicField) => PickedTarget,
): Record<Exclude<TopicKey, 'sales'>, TopicFigure> & { sales: TopicFigure & { units: number } } {
  const fig = (actual: number, field: TopicField): TopicFigure => {
    const p = targetOf(field);
    const f = targetFigure(actual, p.target, asOf);
    return p.from === undefined ? f : { ...f, targetFrom: p.from };
  };
  return {
    visits: fig(counts.visit_agency ?? 0, 'visitTarget'),
    visitedUs: fig(counts.agency_visits_us ?? 0, 'visitedUsTarget'),
    customers: fig(counts.have_customer ?? 0, 'customerTarget'),
    sales: { ...fig(soldValue, 'salesTarget'), units: counts.sold ?? 0 },
    calls: fig(counts.call_agency ?? 0, 'callTarget'),
  };
}

/** The keys a target may be saved with: the five topics, and the two KPI already had. */
export const TARGET_KEYS = ['salesTarget', 'visitTarget', 'callTarget', 'visitedUsTarget', 'customerTarget', 'newAgencyTarget', 'followupTarget'] as const;
export type TargetKey = (typeof TARGET_KEYS)[number];

/**
 * A target value from a form: a whole, non-negative number, null to clear it, undefined to leave it.
 * Sales is money and keeps two decimals; the counts are whole numbers.
 */
export function cleanTarget(key: TargetKey, raw: unknown): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return key === 'salesTarget' ? Math.round(n * 100) / 100 : Math.round(n);
}

/**
 * A visit to an agency that no plan holds, as a row of "We visited agencies" (2026-12-10: "not
 * integrated, data not showing"): an appointment to visit the agency that took place, or a V ticked on
 * the Agency Matrix with no plan behind it. The work ledger counts both (work-ledger.rules.ts), and the
 * sellers' table and the targets read the ledger, so the section lists them too: without them the
 * section's "Visits made" and the sellers' "We visit the agency" would be two numbers for one question.
 * The row has the fields of a plan row; `link` opens the record itself, which is not a plan.
 */
export function ledgerVisitRow(
  i: {
    id: string; source: string; recordId: string; date: string; time: string | null; people: string[]; sellerText: string | null;
    agencyId: string | null; written: string | null; reportState: string | null;
  },
  names: { person: ReadonlyMap<string, string>; agency: ReadonlyMap<string, string> },
  /** What the row is, when it is not a visit: a C ticked on the Matrix is a call (2026-12-15, #4). */
  type?: string,
) {
  const appointment = i.source === 'appointment';
  return {
    id: i.id,
    date: i.date,
    time: i.time,
    employeeId: i.people[0] ?? '',
    people: i.people,
    seller: i.people.map((id) => names.person.get(id)).filter(Boolean).join(', ') || i.sellerText || '—',
    faces: i.people.map((id) => ({ employeeId: id, name: names.person.get(id) ?? '—' })),
    via: null,
    photos: 0,
    agencyId: i.agencyId,
    agency: (i.agencyId && names.agency.get(i.agencyId)) || '—',
    type: type ?? (appointment ? 'Appointment · We Visit the Agency' : 'Agency Matrix · V'),
    status: 'done',
    outcome: null,
    done: true,
    reportComplete: i.reportState === 'written',
    reportState: i.reportState === 'written' ? 'written' as const : 'missing' as const,
    worked: true,
    followUpMissing: false,
    summary: null,
    written: i.written,
    recipient: null,
    link: appointment ? `/appointments?appointment=${i.recordId}` : i.agencyId ? `/agencies/${i.agencyId}` : '/agency-matrix',
  };
}

// ─── the four tiles of the day (owner, 2026-12-15, backlog #4) ────────────────────────────────
//
// Visits by the day the visit really happened; Calls as every call, the phone log and the C ticks on
// the Agency Matrix included, texts apart; Sold from Mango by book date (unchanged); On hold as the
// deals that were on hold on those days, not the board as it stands today.

/** The Bangkok day a visit really happened: its check-in, else (made without one) the day it was planned for. */
export function visitDayOf(p: { planDate: Date; checkin?: { checkinAt?: Date | null } | null }): string {
  const at = p.checkin?.checkinAt;
  return at ? bangkokToday(at) : p.planDate.toISOString().slice(0, 10);
}

/**
 * The visits no plan holds (an appointment that took place, a V on the Matrix), less any a plan visit
 * already counts on the day it really happened: same agency, day and person. The work ledger already
 * kept each of them once against the plans by their plan day; this keeps them once against the day of
 * the check-in, for a plan checked in on another day than it was planned for.
 */
export function visitsNoPlanHolds<T extends { agencyId: string | null; date: string; people: readonly string[] }>(
  others: readonly T[], planVisits: readonly { agencyId: string | null; day: string; people: readonly string[] }[],
): T[] {
  const seen = new Set<string>();
  for (const p of planVisits) for (const id of p.people) seen.add(`${p.agencyId}|${p.day}|${id}`);
  return others.filter((o) => !o.agencyId || !o.people.some((id) => seen.has(`${o.agencyId}|${o.date}|${id}`)));
}

/**
 * Every call once (owner, 2026-12-15: "count every call, including the phone log and the Agency
 * Matrix call ticks"). The phone log counts every call it holds; a call reported by a seller (a call
 * plan made, or C ticked on the Matrix with no plan behind it) is the same call as a logged OUTBOUND
 * call of the same seller, agency and day, so each report uses up one such logged call - the rule the
 * work ledger keeps (work-ledger.rules.ts `withoutRepeats`). What is left of the reports is added to
 * the log: `unmatched`, in the order given (plans first, so a plan is matched before a tick).
 */
export function reportsWithoutLoggedCall<T extends { owner: string | null; agencyId: string | null; day: string }>(
  reports: readonly T[],
  logged: readonly { employeeId: string | null; agencyId: string | null; day: string; direction: string | null }[],
): { unmatched: T[]; matched: number } {
  const left = new Map<string, number>();
  for (const c of logged) {
    if (!c.employeeId || !c.agencyId || c.direction === 'inbound') continue;
    const k = `${c.employeeId}|${c.agencyId}|${c.day}`;
    left.set(k, (left.get(k) ?? 0) + 1);
  }
  const unmatched: T[] = [];
  let matched = 0;
  for (const r of reports) {
    const k = `${r.owner}|${r.agencyId}|${r.day}`;
    const n = r.owner && r.agencyId ? left.get(k) ?? 0 : 0;
    if (n > 0) { left.set(k, n - 1); matched++; } else unmatched.push(r);
  }
  return { unmatched, matched };
}

/** One stage change of a deal (lead_status_history). */
export interface StageChange { changedAt: Date; oldStage: string | null; oldSubStatus: string | null; newStage: string; newSubStatus: string | null }
/** A stretch of a deal's life on one side of the Holding / Reservation bucket (null: not in it, or not known). */
export interface HoldSegment { side: HoldingSide | null; from: Date; to: Date | null; how: 'history' | 'stage date' }

/**
 * Where a deal stood, stretch by stretch, from what is stored (2026-12-15, #4: "the deals that were on
 * hold on that day, not today's state"):
 *
 *  - its stage history: the stage before the first change since the deal was created, then each change;
 *  - a change no history row recorded (restoring a deal, an import) shows only as the deal's stage date
 *    (`stageChangedAt`): its current stage is taken to have begun then;
 *  - a deal with no history at all: its current stage since its stage date (or its creation), and
 *    before that not known - so not counted as on hold.
 */
export function holdSegments(
  d: { status: string; subStatus?: string | null; createdAt?: Date | null; stageChangedAt?: Date | null },
  history: readonly StageChange[],
): HoldSegment[] {
  const born = d.createdAt ?? new Date(0);
  const now = holdingSideOf(d.status, d.subStatus);
  const rows = [...history].sort((a, b) => a.changedAt.getTime() - b.changedAt.getTime());
  const segs: Omit<HoldSegment, 'to'>[] = [];
  if (rows.length) {
    segs.push({ side: holdingSideOf(rows[0].oldStage, rows[0].oldSubStatus), from: born, how: 'history' });
    for (const r of rows) segs.push({ side: holdingSideOf(r.newStage, r.newSubStatus), from: r.changedAt, how: 'history' });
    const last = rows[rows.length - 1].changedAt;
    if (now !== segs[segs.length - 1].side) {
      const at = d.stageChangedAt && d.stageChangedAt.getTime() > last.getTime() ? d.stageChangedAt : last;
      segs.push({ side: now, from: at, how: 'stage date' });
    }
  } else {
    const since = d.stageChangedAt ?? born;
    if (since.getTime() > born.getTime()) segs.push({ side: null, from: born, how: 'stage date' });
    segs.push({ side: now, from: since, how: 'stage date' });
  }
  return segs.map((s, i) => ({ ...s, to: segs[i + 1]?.from ?? null }));
}

/**
 * Was the deal on hold at any time in [from, to) - Holding, or the bucket with no side chosen, as the
 * board's "holding" counts (crm360 `hrHolding`)? The latest such stretch, when it began and ended
 * (null: it has not); or null.
 */
export function onHoldDuring(
  segments: readonly HoldSegment[], from: Date, to: Date,
): { since: Date; until: Date | null; side: 'holding' | 'unsorted'; how: HoldSegment['how'] } | null {
  const held = segments.filter((s) => (s.side === 'holding' || s.side === 'unsorted')
    && (s.to === null || s.to.getTime() > s.from.getTime()) // a stretch of no length (a history row older than the deal)
    && s.from.getTime() < to.getTime() && (s.to === null || s.to.getTime() > from.getTime()));
  const last = held[held.length - 1];
  return last ? { since: last.from, until: last.to, side: last.side as 'holding' | 'unsorted', how: last.how } : null;
}

/** Group 'YYYY-MM-DD' rows by day, oldest first, filling the days with nothing as zeros. */
export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  const start = Date.parse(`${from}T00:00:00.000Z`);
  const end = Date.parse(`${to}T00:00:00.000Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return out;
  for (let t = start, n = 0; t <= end && n < 400; t += 86_400_000, n++) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
