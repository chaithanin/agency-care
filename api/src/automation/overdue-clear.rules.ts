/**
 * Clear old overdue work (owner, 2026-12-10, on the Activity Plan counters "1371 Overdue Plans" and
 * "1273 Overdue Lead Follow-up": "please clear very old task that is not relevant for us, not for
 * online but for others, just old from before 2 month ago").
 *
 * Nothing here runs on its own. A manager opens the dialog on the Plans page, reads the preview and
 * presses Clear; that is the only way these rows change. No I/O in this file: the rules are here so
 * the dialog, the preview and the write all use the same ones, and a test can hold them still.
 *
 * ── What is cleared ──────────────────────────────────────────────────────────────────────────────
 *
 *   PLANS   a visit plan dated BEFORE the cutoff whose status is not Done or Cancelled
 *           → status Cancelled, with the reason in `checkinSkippedReason` (the field the app shows
 *             as "This visit was cancelled - reason: ..."); existing text there is kept and the
 *             reason is appended after it.
 *   LEADS   an ACTIVE customer lead whose next follow-up is BEFORE the start of the cutoff day
 *           (Bangkok) → `nextFollowUpAt` emptied. The lead stays active, with the same owner, the
 *           same status and the same report status.
 *
 * ── What is left alone: "not for online" ─────────────────────────────────────────────────────────
 *
 *   1. leads whose Lead Type is online (`leadType = 'online'`);
 *   2. leads owned (`ownerIds`) by an employee in the Online Sale position;
 *   3. plans of an employee in the Online Sale position (`isAssignerPosition`, the position check
 *      the Online Sale tab already uses);
 *   4. plans linked to an online lead: a task, conversation log or help request on the plan that
 *      names (`customerLeadId`) a lead whose Lead Type is online - a plan has no lead column of its
 *      own, and these three are the records that tie one to a lead;
 *   5. plans whose Type of Customer is "Online Customer" or "Agency with Online Customer".
 *
 * And one that is not about online: a plan whose work HAPPENED - checked in, reported, or the
 * call/text recorded - but whose last step was never saved, so it still reads Pending. The reports
 * count those as work done (common/activity-progress.ts `isWorked`); Cancelled would take them out
 * of every visit and call count for their month. They are left as they are.
 *
 * Plus, as for any clear: everything dated on or after the cutoff, plans already Done or Cancelled,
 * and leads that are not active (they are not counted as overdue anyway).
 */
import { BadRequestException } from '@nestjs/common';
import { businessDay, businessDayStart, parseDayUTC } from '../common/day-range';
import { isAssignerPosition } from '../common/positions';
import { isPlanSettled } from '../common/overdue-plan';
import { isWorked, type ProgressPlan } from '../common/activity-progress';

/** How far back the default cutoff sits: two calendar months before today (owner: "before 2 month ago"). */
export const DEFAULT_MONTHS_BACK = 2;

/** Rows per transaction and per audit record. ~1,300 of each kind is the size this is built for. */
export const CHUNK = 200;

/** The audit entity a clear is recorded under, and the one its undo is recorded under. */
export const CLEAR_ENTITY = 'overdue_clear';
export const UNDO_ENTITY = 'overdue_clear_undo';

/** Type of Customer values on a plan that mean an online customer (web PlansPage CUSTOMER_TYPES). */
export const ONLINE_CUSTOMER_TYPES = ['Online Customer', 'Agency with Online Customer'] as const;

/** The rule, as the dialog prints it. Keep in step with the header of this file. */
export const CLEAR_RULES = {
  clears: [
    'Plans dated before the cutoff that are not Done or Cancelled become Cancelled. The reason is added to the plan\'s cancellation reason.',
    'Active leads whose next follow-up date is before the cutoff lose that date. The lead stays active with its owner; its status and report status do not change.',
  ],
  leavesAlone: [
    'Online leads (Lead Type = Online).',
    'Leads owned by someone in the Online Sale position.',
    'Plans of employees in the Online Sale position.',
    'Plans linked to an online lead (a task, conversation log or help request on the plan that names an online lead).',
    'Plans whose Type of Customer is "Online Customer" or "Agency with Online Customer".',
    'Plans whose work was done (checked in, reported, or the call/text recorded) but never finished in the app: the reports count them as work done.',
    'Everything dated on or after the cutoff, plans already Done or Cancelled, and leads that are not active.',
  ],
} as const;

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * `ymd` minus `months` CALENDAR months. A day the target month does not have lands on that month's
 * last day: 31 Dec → 31 Oct, 30 Apr → 28 Feb (29 in a leap year), 31 May → 31 Mar.
 */
export function monthsBefore(ymd: string, months: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) throw new Error(`not a yyyy-mm-dd day: ${ymd}`);
  const total = Number(m[1]) * 12 + (Number(m[2]) - 1) - months;
  const year = Math.floor(total / 12);
  const month = total - year * 12; // 0-based
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${pad(month + 1)}-${pad(Math.min(Number(m[3]), last))}`;
}

/** Today in Bangkok minus two calendar months - not UTC's today, which is yesterday before 07:00. */
export function defaultCutoff(now: Date = new Date()): string {
  return monthsBefore(businessDay(now).ymd, DEFAULT_MONTHS_BACK);
}

/** The cutoff in both shapes a query needs (see `businessDay` in common/day-range.ts). */
export interface Cutoff {
  /** yyyy-mm-dd, the day itself. Anything dated BEFORE it is cleared. */
  ymd: string;
  /** UTC midnight of that day - for `planDate`, a date-only column. */
  dateKey: Date;
  /** The instant that day begins in Bangkok - for `nextFollowUpAt`, a timestamp. */
  instant: Date;
  /** Today in Bangkok, yyyy-mm-dd. */
  today: string;
}

/**
 * The cutoff a request asked for, or the default when it asked for none.
 *
 * Refused: a day that is not a real yyyy-mm-dd, and a day after today - "overdue" ends at today, so
 * a later cutoff would cancel plans that are still to come.
 */
export function resolveCutoff(value: unknown, now: Date = new Date()): Cutoff {
  const today = businessDay(now).ymd;
  const raw = value === undefined || value === null || value === '' ? defaultCutoff(now) : value;
  const dateKey = typeof raw === 'string' ? parseDayUTC(raw) : undefined;
  if (!dateKey) throw new BadRequestException('The cutoff must be a real calendar date in yyyy-mm-dd form.');
  const ymd = raw as string;
  if (ymd > today) throw new BadRequestException(`The cutoff cannot be later than today (${today}).`);
  return { ymd, dateKey, instant: businessDayStart(dateKey), today };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "10 Oct 2026" - a day nobody can read the wrong way round. */
export function dayWords(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** The reason a cleared plan carries: "Closed as too old (planned before 10 Oct 2026) by Ann on 10 Dec 2026". */
export function clearReason(cutoffYmd: string, byName: string | null | undefined, todayYmd: string): string {
  const who = byName?.trim() || 'a manager';
  return `Closed as too old (planned before ${dayWords(cutoffYmd)}) by ${who} on ${dayWords(todayYmd)}`;
}

/** What `checkinSkippedReason` becomes: the reason, or the existing text with the reason after it. */
export function writtenReason(previous: string | null | undefined, reason: string): string {
  const before = previous?.trim();
  return before ? `${before} - ${reason}` : reason;
}

export type PlanVerdict = 'clear' | 'online_sale_plan' | 'online_customer_plan' | 'online_lead_plan' | 'worked_plan' | 'not_overdue';
export type LeadVerdict = 'clear' | 'online_lead' | 'online_sale_lead' | 'not_overdue';

/** Everything a verdict needs to know beyond the row itself. */
export interface ScopeContext {
  cutoff: Cutoff;
  /** Employees in the Online Sale position - see {@link onlineSaleIds}. */
  onlineSaleEmployeeIds: ReadonlySet<string>;
  /** Plans tied to an online lead through a task, conversation log or help request. */
  onlineLeadPlanIds: ReadonlySet<string>;
}

/** The employees in the Online Sale position, by the position check the Online Sale tab uses. */
export function onlineSaleIds(employees: readonly { id: string; position?: string | null }[]): Set<string> {
  return new Set(employees.filter((e) => isAssignerPosition(e.position)).map((e) => e.id));
}

const dayOf = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10));

export function isOnlineLead(lead: { leadType?: string | null }): boolean {
  return String(lead.leadType ?? '').trim().toLowerCase() === 'online';
}

/** Does the clear touch this plan, and if not, why not. The first reason that applies wins. */
export function planVerdict(
  plan: ProgressPlan & { id: string; planDate: Date | string; status: string; employeeId: string; customerType?: string | null },
  ctx: ScopeContext,
): PlanVerdict {
  if (isPlanSettled(plan.status) || dayOf(plan.planDate) >= ctx.cutoff.ymd) return 'not_overdue';
  if (ctx.onlineSaleEmployeeIds.has(plan.employeeId)) return 'online_sale_plan';
  if (plan.customerType && (ONLINE_CUSTOMER_TYPES as readonly string[]).includes(plan.customerType.trim())) return 'online_customer_plan';
  if (ctx.onlineLeadPlanIds.has(plan.id)) return 'online_lead_plan';
  if (isWorked(plan)) return 'worked_plan';
  return 'clear';
}

/** Does the clear touch this lead, and if not, why not. */
export function leadVerdict(
  lead: { status: string; nextFollowUpAt: Date | null; leadType?: string | null; ownerIds?: string[] | null },
  ctx: Pick<ScopeContext, 'cutoff' | 'onlineSaleEmployeeIds'>,
): LeadVerdict {
  if (lead.status !== 'active' || !lead.nextFollowUpAt || lead.nextFollowUpAt.getTime() >= ctx.cutoff.instant.getTime()) return 'not_overdue';
  if (isOnlineLead(lead)) return 'online_lead';
  if ((lead.ownerIds ?? []).some((id) => ctx.onlineSaleEmployeeIds.has(id))) return 'online_sale_lead';
  return 'clear';
}

/** Split a list into runs of `size`. */
export function chunks<T>(list: readonly T[], size: number = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Group rows that can share one `updateMany` because they share the values it filters and writes. */
export function groupBy<T>(rows: readonly T[], key: (row: T) => string): T[][] {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const g = map.get(k);
    if (g) g.push(r);
    else map.set(k, [r]);
  }
  return [...map.values()];
}

/** One plan as an audit record holds it: enough to put it back exactly. */
export interface ClearedPlan {
  id: string;
  /** status before the clear */
  status: string;
  /** checkinSkippedReason before the clear */
  reason: string | null;
  /** checkinSkippedReason the clear wrote - undo restores only while it is still this */
  written: string;
}

/** One lead as an audit record holds it. */
export interface ClearedLead {
  id: string;
  /** nextFollowUpAt before the clear, ISO */
  nextFollowUpAt: string | null;
}

/** The metadata of one audit record of a clear. Several make up one clear, linked by `batchId`. */
export interface ClearPart {
  batchId: string;
  kind: 'plans' | 'leads';
  part: number;
  cutoff: string;
  /** The `updatedAt` every row of the clear was given - the mark that it has not been changed since. */
  stamp: string;
  by: string | null;
  reason: string;
  note: string;
  plans?: ClearedPlan[];
  leads?: ClearedLead[];
}
