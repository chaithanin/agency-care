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
