import {
  NO_TEAM_MESSAGE, NOT_ALLOWED_MESSAGE, NOT_YOUR_TEAM_MESSAGE, WorkVisibility,
} from '../common/work-visibility';

/**
 * The Agency Matrix's own rules, kept free of Prisma so a spec can hold them to the letter.
 *
 * ## Whose matrix (owner, 2026-12-09: "we need to restric seller can see only his schedual plan not
 * other seller plan")
 *
 * The levels are the shared ones from common/work-visibility.ts — management sees everybody, a
 * closer their own team, everybody else themselves — and this file only says what each level means
 * for "which seller's matrix does this request read or write". Three gaps in the old code are what
 * this closes:
 *
 *   1. A seller whose login had no employee record got the `employeeId` they ASKED for, because the
 *      fallback "maybe sales sent their own id" trusted the request. Reads were clamped afterwards,
 *      writes were not — so that seller could write marks into anybody's matrix.
 *   2. A closer could write marks, substitutes and reschedules for ANY employee: the write path only
 *      asked "is this a manager or closer", never "is this person on your team".
 *   3. An out-of-scope read was silently answered with the caller's own matrix under the other
 *      person's name in the picker. Wrong data presented as right is worse than a refusal, which is
 *      the same reasoning `WorkVisibilityService.resolveTarget` already follows.
 */

/** What the caller is: their level, their own employee id, and their team's employee ids. */
export interface MatrixScope {
  level: WorkVisibility;
  /** The caller's own employee id, or null when the login has no employee record. */
  me: string | null;
  /** A closer's team (employee ids, themselves included); null when no team is set. Unused otherwise. */
  team: string[] | null;
}

export type MatrixTarget =
  | { employeeId: string }
  | { refused: string }
  /** Management asked for nobody and has no employee record of their own — pick a default seller. */
  | { pickDefault: true };

export const NO_EMPLOYEE_MESSAGE =
  'This login has no employee record, so it has no matrix of its own — ask an admin to link it';

/**
 * Which seller's matrix a request may read or write.
 *
 * No request means "my own". A request outside the caller's scope is REFUSED with the reason, never
 * quietly swapped for the caller's own matrix.
 */
export function matrixTarget(scope: MatrixScope, requested?: string | null): MatrixTarget {
  const want = requested?.trim() || null;
  if (scope.level === 'company') {
    if (want) return { employeeId: want };
    return scope.me ? { employeeId: scope.me } : { pickDefault: true };
  }
  if (!scope.me) return { refused: NO_EMPLOYEE_MESSAGE };
  if (!want || want === scope.me) return { employeeId: scope.me };
  if (scope.level === 'self') return { refused: NOT_ALLOWED_MESSAGE };
  if (!scope.team) return { refused: NO_TEAM_MESSAGE };
  return scope.team.includes(want) ? { employeeId: want } : { refused: NOT_YOUR_TEAM_MESSAGE };
}

/** May the caller touch rows that belong to any of these employees (a mark, a plan, an appointment)? */
export function inMatrixScope(scope: MatrixScope, ownerEmployeeIds: (string | null | undefined)[]): boolean {
  if (scope.level === 'company') return true;
  const allowed = new Set(scope.level === 'team' && scope.team ? scope.team : scope.me ? [scope.me] : []);
  return ownerEmployeeIds.some((id) => !!id && allowed.has(id));
}

// ── Done without a plan (owner, 2026-12-09: "show if any new activities been make withouht plan") ──

/** One activity the seller recorded on the Matrix itself (an `agency_activity_marks` row). */
export interface RecordedActivity {
  id: string;
  agencyId: string;
  /** The cell's day, yyyy-mm-dd. */
  date: string;
  activityType: string;
  status: string;
  /** When the row was written. An upsert keeps the first write's time. */
  createdAt: Date;
  /** The Bangkok day `createdAt` falls on, yyyy-mm-dd. */
  createdDay: string;
  /** Written by an appointment's sync (note `[appointment]`): the appointment was the plan. */
  fromAppointment: boolean;
}

/** Something that planned an agency on a day: a P mark, a plan, an appointment or a task. */
export interface PlanEvidence {
  agencyId: string;
  date: string;
  createdAt: Date;
}

/**
 * The recorded activities that were done with no plan for that agency, that seller and that day
 * made BEFORE them.
 *
 * "Before" is the whole rule, and it is a comparison of `createdAt`, not a question of whether a
 * plan exists — because the Matrix makes plans out of activities on its own:
 *
 *   - `syncVisitPlan` creates a VisitPlan for every mark it mirrors, so after a Visit is ticked a
 *     plan for that day exists. It is created AFTER the mark, so it never excuses that mark.
 *   - `syncFromAppointment` ticks P together with C and V when an appointment completes. Those marks
 *     carry the `[appointment]` note and are not flagged: the appointment itself was the plan.
 *   - `closePlanForDay` flips an open P to done when the call or visit is recorded. The P was made
 *     earlier, so the activity counts as planned — which it was.
 *
 * Not flagged either:
 *   - a P cell itself, and anything not `done` (a planned or cancelled cell is not an activity yet);
 *   - an activity whose own cell was put on the calendar on an earlier day than the day it is for —
 *     a C written as "planned" last week and ticked today was planned by its own cell.
 */
export function unplannedActivityIds(activities: RecordedActivity[], plans: PlanEvidence[]): Set<string> {
  const earliest = new Map<string, number>();
  for (const p of plans) {
    const k = `${p.agencyId}|${p.date}`;
    const t = p.createdAt.getTime();
    const prev = earliest.get(k);
    if (prev === undefined || t < prev) earliest.set(k, t);
  }
  const out = new Set<string>();
  for (const a of activities) {
    if (a.status !== 'done' || a.activityType === 'plan' || a.fromAppointment) continue;
    if (a.createdDay < a.date) continue;
    const planned = earliest.get(`${a.agencyId}|${a.date}`);
    if (planned !== undefined && planned < a.createdAt.getTime()) continue;
    out.add(a.id);
  }
  return out;
}

// ── History search ──────────────────────────────────────────────────────────────────────────────

/** The longest window one history search reads: a year, so a slow query cannot be asked for. */
export const HISTORY_MAX_DAYS = 366;
/** The default window when no dates are given: the last 90 days up to today. */
export const HISTORY_DEFAULT_DAYS = 90;
/** The most rows one search returns; the answer says when there were more. */
export const HISTORY_CAP = 300;

/**
 * The words of a query, lower-cased — the same rule as the web's search boxes
 * (web/src/utils/textMatch.ts): every word must be found somewhere in the row, in any order.
 */
export function historyWords(q?: string | null): string[] {
  return (q ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** True when every word is found somewhere in the values. No words matches everything. */
export function historyMatches(values: (string | null | undefined)[], words: string[]): boolean {
  if (!words.length) return true;
  const hay = values.filter((v) => !!v).join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** Names for the follow-up tags as the Matrix shows them, so "need contract" finds the tagged cells. */
export const TAG_WORDS: Record<string, string> = {
  need_answer: 'need answer need ans',
  need_contract: 'need contract',
  report: 'report',
};
