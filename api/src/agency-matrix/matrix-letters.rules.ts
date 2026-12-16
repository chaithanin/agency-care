/**
 * How an appointment of the old U / V / C / B form shows on the Agency Matrix, decided once.
 *
 * It was a private function of the Matrix service, so the Matrix showed a V for an appointment to
 * visit an agency that was marked done, and the reports never counted it: the appointment writes its
 * letters straight onto the Matrix (`syncFromAppointment`) and makes no visit plan, and the reports
 * read the plans (2026-12-10: "it is not correct and not integrated, data not showing"). The work
 * ledger now counts a finished appointment as the work it ticks, by this same table, so the Matrix and
 * the reports cannot read one appointment two ways.
 *
 * No I/O: a test and both readers load it. It imports only common/report-types, which imports nothing.
 */

import { reportOnlyType } from '../common/report-types';

export const ACTIVITY_TYPES = ['plan', 'call', 'line', 'visit', 'visit_us', 'bring_customer', 'event', 'other'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

/**
 * P/C/L/V/U/B/E/O and their colours, as the Agency Matrix draws them (the Excel template and
 * saleMark() in scheduling). It lived in the Matrix service; it is here so the Activity Calendar
 * paints a plan with the same colour the Matrix gives its cell (owner, 2026-12-15: "the colours on
 * the calendar should match the agency matrix") without a second copy. The service re-exports it.
 */
export const ACTIVITY_META: Record<ActivityType, { code: string; label: string; color: string }> = {
  plan:           { code: 'P', label: 'Plan',           color: '#4472C4' }, // blue
  call:           { code: 'C', label: 'Call',           color: '#7030A0' }, // purple
  line:           { code: 'L', label: 'LINE',           color: '#06C755' }, // LINE green
  visit:          { code: 'V', label: 'Visit Agency',   color: '#70AD47' }, // green
  visit_us:       { code: 'U', label: 'Visit Us',       color: '#FFC000' }, // yellow
  bring_customer: { code: 'B', label: 'Bring Customer', color: '#E91E63' }, // pink
  event:          { code: 'E', label: 'Event',          color: '#FF7043' }, // orange
  other:          { code: 'O', label: 'Other',          color: '#8892A0' }, // grey
};

/**
 * VisitPlan.actionType → its Matrix letter. Status-driven for the visit family: a visit not yet made
 * is still a Plan (P), a made one is a Visit (V).
 */
export function planActionLetter(actionType: string | null | undefined, status: string | null | undefined): ActivityType {
  if (actionType === 'call') return 'call';
  if (actionType === 'visit_us' || actionType === 'bring_customer' || actionType === 'other') return actionType;
  return status === 'done' ? 'visit' : 'plan';
}

/**
 * The letter the Matrix shows for one plan: a report-only type says its own letter (2026-12-08),
 * and a Call / Text plan that is not finished shows only as its P (the Matrix holds back the C until
 * the whole workflow is done - #call-text-redesign). Everything else by {@link planActionLetter}.
 */
export function planMatrixLetter(p: {
  workflowTemplate?: string | null; actionType?: string | null; status?: string | null;
}): ActivityType {
  const own = reportOnlyType(p.workflowTemplate);
  if (own) return own.matrix;
  if (p.workflowTemplate === 'call_appointment' && p.status !== 'done') return 'plan';
  return planActionLetter(p.actionType, p.status);
}

/** The Matrix colour of a letter; an unknown letter is grey, like O. */
export function matrixColor(letter: string | null | undefined): string {
  return (ACTIVITY_META as Record<string, { color: string }>)[String(letter ?? '')]?.color ?? ACTIVITY_META.other.color;
}

/** The Matrix letters an appointment can tick: V we visit them, U they visit us, C call, B bring customer. */
export type AppointmentLetter = 'visit' | 'visit_us' | 'call' | 'bring_customer';

/** Appointment.apptType → its Matrix letter, as the appointment form names them ("V · Visit Agency" ...). */
export function apptTypeToMatrix(apptType?: string | null): AppointmentLetter {
  if (apptType === 'site_visit') return 'visit';            // V — we go to the agency
  if (apptType === 'call') return 'call';                   // C — a meeting by phone or LINE
  if (apptType === 'bring_customer') return 'bring_customer'; // B — the agency brings a customer
  return 'visit_us';                                        // U — showroom and the rest: the agency comes to us
}

/** The statuses in which an appointment happened, and the Matrix ticks its letter. */
export const APPOINTMENT_DONE_STATUSES = ['completed', 'done', 'checked_in'];

/**
 * The note on a Matrix mark the appointment wrote, not a person. Such a mark is the appointment's
 * shadow: a reader that counts the appointment itself must not count the mark as well. A mark a person
 * ticked first keeps its own note when the appointment later sets it done.
 */
export const APPOINTMENT_MARK_NOTE = '[appointment]';
