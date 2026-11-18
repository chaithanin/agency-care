/**
 * The Activity Calendar overview's Status filter and its Overdue figure (owner, 2026-11-18: "add
 * search by category, pending, completed, overdue").
 *
 * The page sorts its list with web/src/utils/overviewBuckets.ts; this is the same rule written as
 * the `where` the server counts with. test/appointment/overview-filters.spec.ts runs the server on
 * fixtures and checks the two agree, figure by figure.
 *
 * OVERDUE - an item that is still open and whose date is before today in Bangkok:
 *   appointment  status is not completed, cancelled or no_show, and apptDate < today
 *   visit plan   status is not done or cancelled, and planDate < today
 * apptDate and planDate are `@db.Date` (stored at UTC midnight of the Bangkok day), so "before
 * today" is "< today's date at UTC midnight", with today taken in Bangkok (common/day-range.ts).
 * An item dated today is NOT overdue, however late in the day it is.
 *
 * This module imports nothing, so a test can load it.
 */

export const OVERVIEW_STATUSES = ['pending', 'confirmed', 'completed', 'overdue', 'no_show', 'cancelled'] as const;
export type OverviewStatus = (typeof OVERVIEW_STATUSES)[number];

/** An appointment in one of these is finished with - it can never be overdue. */
export const APPT_CLOSED_STATUSES = ['completed', 'cancelled', 'no_show'];
/** A visit plan in one of these is finished with. */
export const PLAN_CLOSED_STATUSES = ['done', 'cancelled'];

/** `status` as the page sends it; anything not on the list is no filter rather than an empty page. */
export function overviewStatusOf(raw: string | undefined | null): OverviewStatus | null {
  const s = String(raw ?? '').trim();
  return (OVERVIEW_STATUSES as readonly string[]).includes(s) ? (s as OverviewStatus) : null;
}

/** The first moment that is not overdue: today (Bangkok) at UTC midnight, the way a @db.Date is stored. */
export function overdueBefore(bangkokToday: string): Date {
  return new Date(`${bangkokToday}T00:00:00.000Z`);
}

/** Appointments with this status - null = no filter. Every status can be an appointment's. */
export function appointmentStatusWhere(status: OverviewStatus | null, before: Date): Record<string, unknown> | null {
  if (!status) return null;
  if (status === 'overdue') return { AND: [{ status: { notIn: APPT_CLOSED_STATUSES } }, { apptDate: { lt: before } }] };
  return { status };
}

/**
 * Visit plans with this status, sorted into the overview's figures the way `dashboard` always has
 * (done -> completed, cancelled -> cancelled, anything else -> pending).
 *   null  - no filter
 *   false - no visit plan is ever counted under this figure (confirmed, no_show): skip the query
 */
export function planStatusWhere(status: OverviewStatus | null, before: Date): Record<string, unknown> | null | false {
  switch (status) {
    case null: return null;
    case 'completed': return { status: 'done' };
    case 'cancelled': return { status: 'cancelled' };
    case 'pending': return { status: { notIn: PLAN_CLOSED_STATUSES } };
    case 'overdue': return { AND: [{ status: { notIn: PLAN_CLOSED_STATUSES } }, { planDate: { lt: before } }] };
    default: return false;
  }
}

/** The day part of a @db.Date as it arrives - a Date from Prisma, an ISO string over JSON. */
export function dayOf(d: Date | string | null | undefined): string {
  if (!d) return '';
  return d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
}

/** The plan half of OVERDUE, in code - the dashboard already holds every plan in the period. */
export function planIsOverdue(p: { status?: string | null; planDate?: Date | string | null }, bangkokToday: string): boolean {
  if (PLAN_CLOSED_STATUSES.includes(String(p.status ?? ''))) return false;
  const day = dayOf(p.planDate);
  return day !== '' && day < bangkokToday;
}
