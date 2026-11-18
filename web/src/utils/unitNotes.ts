/**
 * What an action on units did NOT do, in words - pure, so it can be tested.
 *
 * Two screens change a unit's status on somebody's behalf and each has a case in which it now
 * deliberately leaves a unit alone:
 *
 *   the price-list import   a unit a deal is holding keeps its status when the sheet would put
 *                           it back on the available list
 *   Cancel on a booking     a unit that was SOLD stays sold; cancelling the booking does not put
 *                           a sold room back on the market
 *
 * Both are right, and both are the kind of right that looks like a bug to the person who asked:
 * "I imported the sheet and A-1204 is still reserved", "I cancelled it and the room is still
 * sold". So each says what it left, and where to change it.
 */

const units = (n: number) => `${n} ${n === 1 ? 'unit' : 'units'}`;

/** Appended to the import result. Empty when every status in the sheet was applied. */
export function importKeptNote(statusKept?: number | null): string {
  if (!statusKept || statusKept < 1) return '';
  return ` ${units(statusKept)} held by a deal kept ${statusKept === 1 ? 'its' : 'their'} status - release ${statusKept === 1 ? 'it' : 'them'} from the deal, or edit the unit.`;
}

/** Shown after a cancel. Empty when the booking had no sold unit. */
export function cancelKeptNote(bookingNo: string | null | undefined, unitsKeptSold?: number | null): string {
  if (!unitsKeptSold || unitsKeptSold < 1) return '';
  const which = bookingNo ? `Booking ${bookingNo}` : 'The booking';
  return `${which} was cancelled. ${units(unitsKeptSold)} already SOLD ${unitsKeptSold === 1 ? 'was' : 'were'} not released - a manager can set ${unitsKeptSold === 1 ? 'it' : 'them'} back to Available on the Price List.`;
}
