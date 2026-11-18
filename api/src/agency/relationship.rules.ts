import type { Prisma } from '@prisma/client';

/**
 * "History with us" on the agency page - the rules behind its figures (owner, 2026-11-18:
 * "there is missing data"; "add here how many times they visit us, or we visit them, or we call
 * them").
 *
 * Each rule lives here once, so the card and the agency's own timeline cannot count one thing two
 * ways. They had: the card said "They visited us 0" for an agency whose timeline listed eight
 * office visits, because the card counted appointment rows and the timeline listed office visits.
 */

/**
 * The office visits of one agency - the SAME filter the timeline's `office_visit` entries are read
 * with. A soft-deleted visit is excluded from both (it is excluded from reporting everywhere).
 */
export const officeVisitsOfAgencyWhere = (agencyId: string): Prisma.OfficeVisitWhereInput => ({
  deletedAt: null,
  agencyId,
});

/**
 * An appointment the agency actually turned up to. `pending`, `confirmed`, `cancelled` and
 * `no_show` are bookings, not visits - the old figure counted all of them, so a cancelled meeting
 * read as a visit.
 */
export const ATTENDED_APPOINTMENT_STATUSES = ['checked_in', 'completed'] as const;

/**
 * How many times the agency came to us.
 *
 * = every live office visit of the agency
 * + every attended appointment that has NO live office visit of its own.
 *
 * The second term is for the old appointment form, whose check-in only stamped the appointment.
 * A gallery appointment's "Customer arrived" creates an office visit (gallery-appointment.service)
 * - counting the appointment as well would count one arrival twice, so an appointment is counted
 * only when no office visit carries its id.
 */
export function theyVisitedUsCount(input: {
  officeVisits: number;
  attendedAppointmentIds: readonly string[];
  appointmentIdsWithOfficeVisit: readonly (string | null)[];
}): { total: number; officeVisits: number; appointmentsAttended: number } {
  const linked = new Set(input.appointmentIdsWithOfficeVisit.filter((x): x is string => !!x));
  const appointmentsAttended = input.attendedAppointmentIds.filter((id) => !linked.has(id)).length;
  return {
    total: input.officeVisits + appointmentsAttended,
    officeVisits: input.officeVisits,
    appointmentsAttended,
  };
}

/**
 * Where a phone call to this agency would come from, and why it is not counted.
 *
 * `call_history` has an `agency_id` column, but nothing fills it: the SureMDM sync writes the
 * device's call log with no agency, and the Call Log page's manual entry form does not send one.
 * A count of it would be 0 for every agency - a figure that reads as "never phoned" when the truth
 * is "not linked". So the card counts the Call / Text activities sellers record against the agency
 * instead, and says so.
 */
export const PHONE_CALLS_BASIS =
  'Call / Text activities recorded on this agency. Phone-system call logs are not linked to agencies, so they are not counted.';
