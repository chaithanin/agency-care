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
 * No I/O: a test and both readers load it.
 */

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
