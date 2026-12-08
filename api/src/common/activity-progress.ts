import type { Prisma } from '@prisma/client';

/**
 * Was the work done, and did the seller write it up? (2026-12-08)
 *
 * The reports answered both from `status === 'done'`, and a plan only becomes done when its LAST step,
 * Next Action, is saved. On 7 December nine calls and visits had been made - five of them with a
 * report saved - and every one read "Pending", so the Manager Report showed 0 agency visits and the
 * Dashboard 3 calls: "it has a bug, the data is not connected to our reports".
 *
 * So the record decides, not the last button:
 *
 *   reported   there is a report (a VisitReport row exists only when somebody saved one)
 *   worked     it happened: done, or reported, or checked in at the agency, or the call/text recorded
 *   missing    it happened, or its day has passed, and there is no report: the red mark
 *   waiting    its day has not passed and nothing has happened yet
 *   cancelled  cancelled, moved or postponed: no report is owed
 *
 * A report without its Next Action is reported, with `followUpMissing`: the seller still owes the
 * follow-up date, and the plan itself stays Pending until it is set.
 *
 * Imports only a type, so a test and every report can load it.
 */

/** Statuses that take a plan out of the day's work. */
export const OFF_PLAN_STATUSES = ['cancelled', 'rescheduled', 'postponed'];

export type ProgressPlan = {
  status?: string | null;
  report?: unknown;
  checkin?: unknown;
  /** Set when the seller records the call or the message itself. */
  communicationType?: string | null;
};

/** The columns the rules read, to spread into a Prisma `select`. */
export const PROGRESS_SELECT = {
  status: true, planDate: true, communicationType: true,
  checkin: { select: { id: true } }, report: { select: { id: true } },
} as const;

export const isOffPlan = (p: ProgressPlan) => OFF_PLAN_STATUSES.includes(String(p.status ?? ''));
export const isReported = (p: ProgressPlan) => !isOffPlan(p) && !!p.report;
export const isWorked = (p: ProgressPlan) =>
  !isOffPlan(p) && (p.status === 'done' || !!p.report || !!p.checkin || !!p.communicationType);

/** `isWorked` for the database. It brings its own `OR`: beside another one, put it inside `AND`. */
export const workedWhere = (): Prisma.VisitPlanWhereInput => ({
  status: { notIn: OFF_PLAN_STATUSES as never },
  OR: [{ status: 'done' }, { report: { isNot: null } }, { checkin: { isNot: null } }, { communicationType: { not: null } }],
});

export type ReportState = 'written' | 'missing' | 'waiting' | 'cancelled';

/** `day` is the plan's date key and `today` the Bangkok day, both yyyy-mm-dd. */
export function reportState(p: ProgressPlan, day: string, today: string): ReportState {
  if (isOffPlan(p)) return 'cancelled';
  if (p.report) return 'written';
  return isWorked(p) || day < today ? 'missing' : 'waiting';
}

/** Everything a list needs to mark one plan. */
export function progressOf(p: ProgressPlan & { planDate: Date }, today: string) {
  const state = reportState(p, p.planDate.toISOString().slice(0, 10), today);
  return { reportState: state, worked: isWorked(p), followUpMissing: state === 'written' && p.status !== 'done' };
}
