/**
 * Who a holding belongs to - pure rules.
 *
 * ── Two kinds of id that look the same ──────────────────────────────────────
 *
 *     Booking.saleId, Booking.closerId              USER ids      (the login account)
 *     HoldingUnit.sellerId, closerId, managerId     EMPLOYEE ids  (the staff record)
 *
 * Both are cuids. Nothing in the schema relates the holding columns to a table, so the database
 * accepts either. Everything that READS a holding assumes an employee id: the "is this mine?"
 * check, the name lookup, and `userIdsForEmployees` behind every reminder.
 *
 * "Send for Holding" (#335) filled the holding's seller and closer from the deal - user ids into
 * employee columns. The row saved. The seller then could not open their own holding ("This is not
 * your holding"), it was missing from their list, both names were blank, and no reminder reached
 * anybody. Found in review the day it shipped, before any holding had been created.
 *
 * This is the third time in this codebase an id of one kind has been written where the other was
 * read. The fix is not to pass the right one from that dialog; it is that the place which STORES
 * the id decides what it is. Whatever a caller sends - an employee id, a user id from a deal, or
 * a stale page still sending the old thing - what is written is an employee id or nothing.
 */

export interface StaffRow {
  /** Employee id. */
  id: string;
  /** The login account this employee is, when there is one. */
  userId?: string | null;
}

/**
 * The employee id that `id` means, or null when it means nobody known.
 *
 * An employee id wins over a user id, so an id that is somehow both resolves to the employee it
 * names rather than to whoever happens to have that account.
 */
export function toEmployeeId(id: string | null | undefined, staff: StaffRow[]): string | null {
  const v = typeof id === 'string' ? id.trim() : '';
  if (!v) return null;
  if (staff.some((s) => s.id === v)) return v;
  return staff.find((s) => s.userId === v)?.id ?? null;
}

/** Every id worth looking up, so the caller can fetch the staff rows in one query. */
export function idsToResolve(
  dto: { sellerId?: string | null; closerId?: string | null; managerId?: string | null },
  deal: { saleId?: string | null; closerId?: string | null } | null | undefined,
): string[] {
  const all = [dto.sellerId, dto.closerId, dto.managerId, deal?.saleId, deal?.closerId];
  return [...new Set(all.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean))];
}

/**
 * The seller, closer and manager to store on a new holding.
 *
 * Seller: whoever was named, else the deal's seller, else the person creating it. The deal comes
 * before the creator on purpose - a manager who sends somebody else's deal for holding is not the
 * seller of it.
 *
 * Closer: whoever was named, else the deal's closer, else nobody. The creator is never assumed to
 * be the closer.
 *
 * A named id that resolves to nobody falls through to the next choice rather than being stored:
 * an id nothing can read is worse than an empty column, because it looks assigned.
 */
export function holdingPeople(
  dto: { sellerId?: string | null; closerId?: string | null; managerId?: string | null },
  deal: { saleId?: string | null; closerId?: string | null } | null | undefined,
  staff: StaffRow[],
  actorEmployeeId?: string | null,
): { sellerId: string | null; closerId: string | null; managerId: string | null } {
  return {
    sellerId: toEmployeeId(dto.sellerId, staff) ?? toEmployeeId(deal?.saleId, staff) ?? actorEmployeeId ?? null,
    closerId: toEmployeeId(dto.closerId, staff) ?? toEmployeeId(deal?.closerId, staff),
    managerId: toEmployeeId(dto.managerId, staff),
  };
}
