import { businessDayStart, parseDayUTC } from '../common/day-range';

/**
 * Who may open the Booking page and work on it (owner, 2026-12-09: "restriction sales team cannot
 * enter this page only managment").
 *
 * The page lists every deal in the company with its price, deposit and customer, and moves deals
 * between stages; the sales team works their own deals on the Deals board. So its list, its counts
 * and its writes are management's: manager, admin, super admin. A closer is not management here.
 * The web keeps the menu and the route in step with this (web/src/auth/managementAccess.tsx).
 *
 * What stays open is what other pages need from the same controller: units, the price list and
 * its files, the quota report.
 */
export const BOOKING_REGISTER_ROLES = ['manager', 'super_admin', 'admin'] as const;

export interface BookingListFilter { status?: string; from?: string; to?: string }

/**
 * The deals the Booking tab lists — and the deals its stage chips count.
 *
 * They were two queries. The list left out deleted deals, imported history (`legacy`) and
 * anything older than the start date, and narrowed to the dates chosen; the chips counted every
 * row in the table. So "Booking · 40" sat above a list of 12. One definition now serves both; the
 * chips leave out only the stage, which is what they split by.
 *
 * `startDate` is Deals → Stage Settings' start date, floored on the day the deal was entered,
 * as this list always did. The dates chosen on the page filter on the booking date — when a
 * booking happened — and `to` counts in full.
 */
export function bookingListWhere(f: BookingListFilter, startDate?: string | null): Record<string, unknown> {
  const where: Record<string, unknown> = {
    deletedAt: null,
    dataScope: { not: 'legacy' }, // imported history is on /venio
  };
  if (f.status) where.status = f.status;
  const from = parseDayUTC(f.from);
  const to = parseDayUTC(f.to);
  if (from || to) {
    where.bookingDate = {
      ...(from ? { gte: from } : {}),
      ...(to ? { lt: new Date(to.getTime() + 86400000) } : {}),
    };
  }
  if (startDate) {
    const d = new Date(`${startDate}T00:00:00.000Z`);
    if (!isNaN(d.getTime())) where.createdAt = { gte: businessDayStart(d) }; // the same Bangkok-day floor as Deals
  }
  return where;
}

interface Dated { bookingDate?: Date | null; createdAt: Date }

/**
 * Newest first by the day the unit was booked (owner, 2026-12-09: "the newset unit on the top of
 * the list"). A deal not booked yet has no booking day, so it goes by the day it was entered; on
 * the same day, the one entered later comes first. It was by the day entered alone, so a booking
 * keyed in today for a unit booked last month sat above last week's bookings.
 */
export function newestBookedFirst<T extends Dated>(rows: T[]): T[] {
  const day = (r: Dated) => (r.bookingDate ?? r.createdAt).getTime();
  return [...rows].sort((a, b) => day(b) - day(a) || b.createdAt.getTime() - a.createdAt.getTime());
}
