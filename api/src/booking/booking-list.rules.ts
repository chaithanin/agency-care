import type { Prisma } from '@prisma/client';
import { bangkokToday, businessDayStart, parseDayUTC, requireDayUTC } from '../common/day-range';
import type { Sight } from '../common/customer-sight';
import { MERGED_STAGE } from '../common/report-status-stage';

/**
 * Who may work on the Booking page (owner, 2026-12-09: "restriction sales team cannot enter this
 * page only managment").
 *
 * The page moves deals between stages, takes deposits and creates bookings, and the Sold tab
 * restores closed deals. Those writes are management's: manager, admin, super admin. A closer is
 * not management here. The management sales report on the Sold tab (#37) is management's too.
 *
 * What stays open is what other pages need from the same controller: units, the price list and
 * its files, the quota report.
 */
export const BOOKING_REGISTER_ROLES = ['manager', 'super_admin', 'admin'] as const;

/**
 * Who may READ the Booking page (owner, 2026-12-15, #15: sellers may open Booking, each to their
 * own deals). Management, and the sales team: `sales` also lets in `staff` and `read_only`
 * (auth/guards.ts ROLE_IMPLIES), which see exactly what sales sees. Not HR, marketing or an agency
 * login. WHICH deals each of them sees is `bookingPageSightWhere`, decided on the server.
 * The web keeps the menu and the page in step with this (web/src/auth/managementAccess.tsx).
 */
export const BOOKING_READ_ROLES = [...BOOKING_REGISTER_ROLES, 'closer', 'sales'] as const;

/**
 * The deals a person sees on the Booking page (owner, 2026-12-15, #15): "each seller sees ONLY the
 * deals they are on, as seller or closer; team leaders see their team's deals; management sees
 * everything". `null` = no limit; put it in an `AND`, never spread it.
 *
 * Read from the shared sight (common/customer-sight.ts): `userIds` is the person, and for the
 * leader set on a team (Team.leaderId) the team's members as well. It is narrower than the deals
 * board's rule (deals/deal-sight.ts), which also opens the deals of the customers in a person's
 * sight and the deals they only keyed in: the owner asked for the deals they are ON here.
 */
export function bookingPageSightWhere(s: Sight): Prisma.BookingWhereInput | null {
  if (s.all) return null;
  // an empty list matches nothing, which is the safe answer for an account with nobody behind it
  return { OR: [{ saleId: { in: s.userIds } }, { closerId: { in: s.userIds } }] };
}

export interface BookingListFilter {
  status?: string; from?: string; to?: string;
  /** The viewing date, from and to, both days counted in full (owner, 2026-12-15, #15). */
  viewedFrom?: string; viewedTo?: string;
  /** The deals of these sellers only (`Booking.saleId`, user ids) - #40, 2026-12-16. */
  sellerIds?: string[];
  /** The deals of one project - #40. See `bookingProjectWhere`. */
  project?: BookingProject;
}

/**
 * A project the Booking tab is narrowed to (#40, owner 2026-12-16: "filter by project or seller").
 * A deal names its project in one of four places, so the name comes with the ids that also stand
 * for it: the Project master rows of that name, and the rooms on the unit list of that project.
 */
export interface BookingProject { name: string; projectIds: string[]; unitIds: string[] }

/** `a,b,,a` → `['a', 'b']`: the ids of a comma list, each once. */
export function idList(raw: string | null | undefined): string[] {
  return [...new Set(String(raw ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
}

/**
 * The deals of one project, wherever the deal keeps it: the Project master (`projectId`), a project
 * typed as Other or kept by a Leads-board deal (`projectName`), the rooms picked from the unit list
 * (`unitIds`), or, for a deal with none of those, the project it is interested in - which is what
 * the table's Project column falls back to, so a deal is found under the project it is shown with.
 */
export function bookingProjectWhere(p: BookingProject): Prisma.BookingWhereInput {
  return {
    OR: [
      ...(p.projectIds.length ? [{ projectId: { in: p.projectIds } }] : []),
      { projectName: { equals: p.name, mode: 'insensitive' } },
      ...(p.unitIds.length ? [{ unitIds: { hasSome: p.unitIds } }] : []),
      { interestedProjects: { has: p.name } },
    ],
  };
}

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
  // The viewing date is a DATE column like the booking date, so its days are its own keys.
  const viewedFrom = parseDayUTC(f.viewedFrom);
  const viewedTo = parseDayUTC(f.viewedTo);
  if (viewedFrom || viewedTo) {
    where.viewingDate = {
      ...(viewedFrom ? { gte: viewedFrom } : {}),
      ...(viewedTo ? { lt: new Date(viewedTo.getTime() + 86400000) } : {}),
    };
  }
  if (startDate) {
    const d = new Date(`${startDate}T00:00:00.000Z`);
    if (!isNaN(d.getTime())) where.createdAt = { gte: businessDayStart(d) }; // the same Bangkok-day floor as Deals
  }
  // #40: the seller and the project. Both only narrow: the caller ANDs its sight on top, so a
  // seller who names another seller gets nothing they could not already see.
  if (f.sellerIds?.length) where.saleId = { in: f.sellerIds };
  if (f.project?.name) where.AND = [bookingProjectWhere(f.project)];
  return where;
}

/** Add a condition to a `where` built above without replacing the ones its `AND` already holds. */
export function andAlso(where: Record<string, unknown>, cond: Record<string, unknown>): void {
  where.AND = [...(Array.isArray(where.AND) ? where.AND : []), cond];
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

// ── The Booking table (owner, 2026-12-15, #15: "show all units with the customer, prices and
//    booking date, and let the customer open their profile") ────────────────────────────────────

/** A room on the unit list, as much of it as the table shows. */
export interface UnitRow {
  id: string; project: string; building: string | null; floor: string | null; room: string; roomType: string | null;
  priceFQ: number | null; priceTC: number | null;
}

/** One room of a deal as the Booking table shows it; `id` null = a room typed on the deal. */
export interface BookingUnitView {
  id: string | null; project: string | null; building: string | null; floor: string | null;
  room: string; roomType: string | null;
  /** The room's own list price (FQ, else TC) - the reference price the Price List and New Booking use. */
  price: number | null;
}

interface DealUnits {
  unitIds?: string[] | null; unitId?: string | null;
  building?: string | null; floor?: string | null; unit?: string | null; roomType?: string | null;
}

/** The deal's picked unit ids, the sold one included, each once and in the order picked. */
export function pickedUnitIds(d: DealUnits): string[] {
  return [...new Set([...(d.unitIds ?? []), d.unitId].filter((x): x is string => !!x))];
}

const roomKey = (v: string | null | undefined) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Every room of a deal. A booking made on this page TYPES its room (building, floor, unit, room
 * type); a deal from the Leads board PICKS its rooms from the unit list (`unitIds`, and `unitId`
 * once it is sold), and left those typed fields empty - so its rooms showed as blank here. The
 * picked rooms come first, each with its own list price; the typed room is added when nothing was
 * picked, or when it is not one of the picked rooms. A picked room since deleted from the unit
 * list is left out rather than shown as an empty line.
 */
export function bookingUnits(d: DealUnits, units: ReadonlyMap<string, UnitRow>, project: string | null): BookingUnitView[] {
  const out: BookingUnitView[] = pickedUnitIds(d)
    .map((id) => units.get(id))
    .filter((u): u is UnitRow => !!u)
    .map((u) => ({
      id: u.id, project: u.project, building: u.building, floor: u.floor, room: u.room, roomType: u.roomType,
      price: u.priceFQ ?? u.priceTC ?? null,
    }));
  const typed = (d.unit ?? '').trim();
  if (typed && !out.some((u) => roomKey(u.room) === roomKey(typed) || roomKey(`${u.building ?? ''}${u.room}`) === roomKey(typed))) {
    out.push({ id: null, project, building: d.building ?? null, floor: d.floor ?? null, room: typed, roomType: d.roomType ?? null, price: null });
  }
  return out;
}

/**
 * The deal's price. The price on the deal when there is one; for a Leads-board deal with no price
 * typed, the sum of its rooms' list prices, said as such (`from: 'units'`) so it is never read as
 * the agreed price.
 */
export function bookingPrice(d: { sellingPrice?: number | null }, units: readonly BookingUnitView[]): { price: number | null; from: 'deal' | 'units' | null } {
  if (d.sellingPrice != null) return { price: d.sellingPrice, from: 'deal' };
  const listed = units.map((u) => u.price).filter((p): p is number => p != null);
  return listed.length ? { price: Math.round(listed.reduce((a, b) => a + b, 0) * 100) / 100, from: 'units' } : { price: null, from: null };
}

/**
 * The stage moves that mean "booked", for a deal with no booking date: a Leads-board deal records
 * none, only its moves on the board (lead_status_history). Reserved on the merged column, or moved
 * to Booking or any stage after it (the Booking page's own ladder; `reserve` is the stage the merged
 * column replaced). Holding alone is not a booking.
 */
export const BOOKED_STAGES = ['reserve', 'booking', 'deposit', 'contract', 'transfer', 'completed'] as const;
export function bookedMoveWhere(bookingIds: string[]): Prisma.LeadStatusHistoryWhereInput {
  return {
    bookingId: { in: bookingIds },
    OR: [{ newStage: MERGED_STAGE, newSubStatus: 'reservation' }, { newStage: { in: [...BOOKED_STAGES] } }],
  };
}

/**
 * The day the deal was booked, yyyy-mm-dd: the booking date typed on the deal, else the Bangkok day
 * of its first booked move on the Leads board, else none ("Not booked yet"). `from` says which.
 */
export function bookedOn(d: { bookingDate?: Date | null }, firstBookedMove: Date | null | undefined): { day: string | null; from: 'booking' | 'board' | null } {
  if (d.bookingDate) return { day: d.bookingDate.toISOString().slice(0, 10), from: 'booking' };
  if (firstBookedMove) return { day: bangkokToday(firstBookedMove), from: 'board' };
  return { day: null, from: null };
}

// ── The viewing date (owner, 2026-12-15, #15: approved as one new column, bookings.viewing_date) ──

/**
 * The viewing date a write sends, as the day it names: '' or null clears it; anything that is not a
 * real yyyy-mm-dd day (an ISO time is read by its date) is a 400 naming the field, never a silent
 * null, because a date that quietly vanished is one the team believes they saved.
 */
export function viewingDateOf(v: unknown): Date | null {
  if (v === '' || v == null) return null;
  return requireDayUTC(typeof v === 'string' ? v.slice(0, 10) : v, 'The viewing date');
}

/** The viewing date as the day the table shows, or null. */
export function viewingDay(r: { viewingDate?: Date | null }): string | null {
  return r.viewingDate ? r.viewingDate.toISOString().slice(0, 10) : null;
}
