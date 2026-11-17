/**
 * The next plan on an office visit: what is intended, when, and where it has got to.
 *
 * `next_visit_date` already existed and already held the date — the form called it "Next
 * Appointment" and nothing displayed it, so it was a date nobody could see. It is the Next Plan
 * Date now; no data moves.
 *
 * The status is new. Four words or nothing, enforced by a CHECK constraint as well as here,
 * because a status that can be free text stops being a status the first time somebody types
 * "waiting for K.Nick".
 */

export const NEXT_PLAN_STATUSES = ['planned', 'in_progress', 'done', 'cancelled'] as const;
export type NextPlanStatus = (typeof NEXT_PLAN_STATUSES)[number];

export const NEXT_PLAN_STATUS_LABEL: Record<string, string> = {
  planned: 'Planned',
  in_progress: 'In progress',
  done: 'Done',
  cancelled: 'Cancelled',
};

/** What it looks like on screen. Cancelled is grey, not red — it was called off, not failed. */
export const NEXT_PLAN_STATUS_TONE: Record<string, 'default' | 'info' | 'success' | 'warning'> = {
  planned: 'warning',
  in_progress: 'info',
  done: 'success',
  cancelled: 'default',
};

export function isNextPlanStatus(v: unknown): v is NextPlanStatus {
  return typeof v === 'string' && (NEXT_PLAN_STATUSES as readonly string[]).includes(v);
}

/**
 * What to store. Anything that is not one of the four is dropped rather than saved, so a stray
 * value from an old client or a hand-made request cannot get past the constraint and fail the
 * whole write.
 */
export function normaliseNextPlanStatus(v: unknown): NextPlanStatus | null {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim().toLowerCase().replace(/[\s-]+/g, '_');
  return isNextPlanStatus(s) ? s : null;
}

/** Wording for a status that is set, or a dash. Never the raw key. */
export function nextPlanStatusLabel(v?: string | null): string {
  if (!v) return '—';
  return NEXT_PLAN_STATUS_LABEL[v] ?? v;
}

/**
 * Calendar colours. The next plan is a SEPARATE event from the visit it was written on — the visit
 * sits on the day it happened, the plan sits on the day it is due — so it needs a palette of its
 * own that none of the four existing sources already uses (office visit purposes, site-visit green,
 * task priorities).
 *
 * `done` is grey rather than green on purpose: a finished plan is history on the calendar, and
 * green already means "site visit" there.
 */
export const NEXT_PLAN_STATUS_COLOR: Record<NextPlanStatus, string> = {
  planned: '#F59E0B',
  in_progress: '#6366F1',
  done: '#94A3B8',
  cancelled: '#CBD5E1',
};

/** A plan with a date but no status set is a plan: the date IS the intent. */
export const NEXT_PLAN_DEFAULT_STATUS: NextPlanStatus = 'planned';

export function nextPlanColor(v?: string | null): string {
  return NEXT_PLAN_STATUS_COLOR[(v ?? NEXT_PLAN_DEFAULT_STATUS) as NextPlanStatus]
    ?? NEXT_PLAN_STATUS_COLOR[NEXT_PLAN_DEFAULT_STATUS];
}

/**
 * Does this next plan belong on the calendar?
 *
 * Cancelled is dropped, exactly as a cancelled appointment and a cancelled visit plan are dropped
 * by the same endpoint — it was called off, so it is not work anybody still has to do. `done` is
 * KEPT: the calendar shows completed office visits and completed tasks too, and a month that
 * silently loses its finished follow-ups reads as a month where nobody followed anything up.
 */
export function nextPlanOnCalendar(v: { nextVisitDate?: Date | null; nextPlanStatus?: string | null }): boolean {
  if (!v.nextVisitDate) return false;
  return normaliseNextPlanStatus(v.nextPlanStatus) !== 'cancelled';
}
