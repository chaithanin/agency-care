import type { Prisma } from '@prisma/client';
import { isRental as isRentalDeal } from '../deals/deal-kind';
import { connectedCallWhere } from '../calling/agency-phone-match.rules';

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
 * Which agency, or agencies, a where-builder below is for: one id (the agency page), or a filter
 * such as `{ not: null }` (every agency at once, the Master Agency list - agency-master.rules). One
 * builder for both, so the list and the page cannot count one thing two ways.
 */
export type AgencyIdFilter = string | { in: string[] } | { not: null };

/**
 * The office visits of one agency - the SAME filter the timeline's `office_visit` entries are read
 * with. A soft-deleted visit is excluded from both (it is excluded from reporting everywhere).
 */
export const officeVisitsOfAgencyWhere = (agencyId: AgencyIdFilter): Prisma.OfficeVisitWhereInput => ({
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
 * What "Calls / texts we made" counts (owner, 2026-11-18: "Match real phone calls to agencies by
 * phone number").
 *
 * Two kinds of record, added together and also returned apart so the card can say which is which:
 *
 *  - Call / Text activities sellers record against the agency (a completed `call_appointment`
 *    plan, reporting-metrics R2);
 *  - real phone calls from the call log (SureMDM devices and the Call Log's manual form) that are
 *    linked to the agency by phone number (calling/agency-phone-match.rules.ts) - OUTGOING calls
 *    that connected, by `phoneCallsWeMadeWhere` below.
 *
 * Until 2026-11-18 `call_history.agency_id` was filled by nothing, so phone calls were not counted
 * and this text said so. They are linked now, but only where the number is on exactly one agency;
 * a call to a number on no agency record, or on two, is not counted here. And one conversation can
 * be on both lists - a seller who also records the call as a Call / Text activity - so the total
 * can count it twice; the breakdown shows each line on its own.
 */
export const PHONE_CALLS_BASIS =
  'Call / Text activities recorded on this agency, plus outgoing phone calls from the call log that connected and whose number is on this agency only. '
  + 'A call to a number on no agency, or on more than one, is not counted. A call that a seller also recorded as a Call / Text activity is counted once in each.';

/**
 * An outgoing phone call to this agency that connected: the agency's linked rows of `call_history`,
 * `outbound`, by the connected-call rule (completed, not a zero-second ring).
 */
export const phoneCallsWeMadeWhere = (agencyId: AgencyIdFilter): Prisma.CallHistoryWhereInput => ({
  agencyId,
  direction: 'outbound',
  ...connectedCallWhere(),
});

/**
 * Open SALE deals with no selling price yet (owner, 2026-11-18). Royal Property Pro showed
 * "฿0 in progress" for two open deals whose price nobody had entered - a 0 that reads as "worth
 * nothing" when the truth is "not priced yet". Rentals are valued by rent, never here.
 */
export function unpricedOpenDeals(deals: readonly { dealType?: string | null; sellingPrice?: unknown }[]): number {
  return deals.filter((d) => !isRentalDeal({ dealType: d.dealType }) && !(Number(d.sellingPrice ?? 0) > 0)).length;
}
