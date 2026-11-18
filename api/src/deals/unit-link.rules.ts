import { MERGED_STAGE } from '../common/report-status-stage';
import { UnitState, unitBlockedBy } from './sold-deal.rules';

/**
 * Which units a deal is for — pure rules (owner, 2026-11-17: "เชื่อมต่อข้อมูลกับข้อมูล booking").
 *
 * ── What was there ──────────────────────────────────────────────────────────
 *
 * A deal could not say which unit it was for. The field the Leads dialog calls "Unit" is
 * `unitCount` — a QUANTITY. `Booking.unit` holds a room number as free text and the Leads form
 * never touched it. The real `Unit` row was linked to a deal in exactly two places:
 *
 *     the Bookings page, when a booking is created with a unitId   → status 'booked'
 *     Convert to Sold Deal                                          → status 'sold'
 *
 * So a deal sitting in the pipeline held nothing. Two salespeople could both be selling A-1204,
 * and the second one found out at conversion — after talking to a customer — with "This unit is
 * already held by another deal".
 *
 * ── The shape the owner chose ───────────────────────────────────────────────
 *
 * Pick early, hold late. Units can be attached to a deal at any stage, and that attachment is
 * NOT exclusive: it is what this deal is working on. The hold — the exclusive one, the one that
 * stops anybody else — happens when the deal reaches Holding / Reservation, and is released when
 * it falls back out or is lost.
 *
 * That is why the picked set lives on the deal (`Booking.unitIds`) and the hold lives on the unit
 * (`Unit.bookingId` + `status`), rather than one field trying to mean both. A single field would
 * have to answer "is this unit taken?" with "it depends what stage some other row is at".
 *
 * ── The one rule that is NOT re-written here ────────────────────────────────
 *
 * Whether a unit may be taken at all is still `unitBlockedBy` from sold-deal.rules.ts. Picking and
 * converting ask the same question and must get the same answer; a second copy of it is how a unit
 * becomes pickable on one screen and refused on the next.
 */

/**
 * The stages at which a deal HOLDS the units it has picked.
 *
 * `holding_reservation` is the merged Holding / Reservation stage — the point at which the company
 * tells a customer the unit is theirs for now, which is exactly when nobody else may have it.
 * Won stages hold too, but by the stronger `sold` route; they are listed so that a deal moving
 * from Holding to Sold is never momentarily seen as releasing its units.
 */
export const HOLDING_STAGES = [MERGED_STAGE, 'completed'];

/**
 * The status this mechanism writes when it takes a unit, and the ONLY one it may undo.
 *
 * `Unit.bookingId` is not ours alone. The Bookings page writes it too, with status `booked`, and
 * never touches `unitIds`. The first version of the release rule read "every unit pointing at
 * this deal that is not sold and not in the picked list" - which described a Bookings-page room
 * exactly, so dragging that deal's card on the board handed a booked room back to the available
 * list. Found in review on the day it shipped; two units on production matched.
 *
 * A hold is identified by what it wrote, not by what it happens to point at.
 */
export const HOLD_STATUS = 'reserved';

/** A unit nobody has. The only status a hold may be taken FROM, and what a release puts back. */
export const AVAILABLE_STATUS = 'available';

export interface DealStageState {
  status: string;
  /** A won stage holds regardless of its key — stage keys are configurable per deployment. */
  isWon?: boolean | null;
  deletedAt?: Date | null;
}

/** Does a deal at this stage hold its units exclusively? */
export function holdsUnits(deal: DealStageState): boolean {
  if (deal.deletedAt) return false;
  if (deal.isWon) return true;
  return HOLDING_STAGES.includes(deal.status);
}

/**
 * The unit ids to store, from what the client sent.
 *
 * Deduplicated and trimmed, because the same unit twice would double the derived unit count — the
 * figure that feeds every "how many units did we sell" report.
 */
export function normaliseUnitIds(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const raw of v) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * How many units the deal is for.
 *
 * Once units are picked, the count is DERIVED from them: the owner's call, so the number and the
 * list cannot disagree in a report. With nothing picked it keeps whatever was typed, because most
 * deals in the system have a count and no units and must not all silently become 1.
 */
export function unitCountFor(unitIds: string[], typed: number | null | undefined): number {
  if (unitIds.length) return unitIds.length;
  const n = Number(typed);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

/** Is the unit count the user's to type, or does the picked list decide it? */
export function unitCountIsDerived(unitIds: string[] | null | undefined): boolean {
  return !!unitIds?.length;
}

export interface PickRefusal { unitId: string; reason: string }

/**
 * Which of the picked units this deal may not have, and why.
 *
 * Asked on every write rather than only when the hold is taken: a unit that somebody else took
 * while this deal was being edited should be reported at save time, not silently kept in a list
 * that will fail later at a worse moment.
 */
export function refusedPicks(units: UnitState[], dealId: string): PickRefusal[] {
  const out: PickRefusal[] = [];
  for (const u of units) {
    const reason = unitBlockedBy(u, dealId);
    if (reason) out.push({ unitId: u.id, reason });
  }
  return out;
}

/**
 * The picks a save is ADDING - the only ones it is asked about.
 *
 * `refusedPicks` used to be run over the whole list on every save, and the deal dialog sends the
 * whole list on every save. So a unit this deal picked early, which another deal later took,
 * made every edit of this deal fail - a note could not be changed - and the picker, which lists
 * what the deal MAY take, could not even show the unit for it to be removed.
 *
 * A pick already on the deal is a fact about the deal, not a request. It stays until somebody
 * removes it, and the picker says what has become of it (`pickState`).
 */
export function addedPicks(picked: string[], before: string[] | null | undefined): string[] {
  const had = before ?? [];
  return picked.filter((id) => !had.includes(id));
}

export type PickState = 'held' | 'free' | 'taken' | 'gone';

/**
 * What is true, for this deal, of a unit it lists.
 *
 *   held    the unit points at this deal
 *   free    nobody has it; this deal would get it on reaching Holding / Reservation
 *   taken   another deal has it, or it is marked sold / booked / reserved by something else
 *   gone    the unit row no longer exists
 *
 * `taken` is decided by `unitBlockedBy`, the same rule that refuses a new pick - so the picker
 * cannot call a unit fine that the save would refuse, or the other way round.
 */
export function pickState(unit: UnitState | null | undefined, dealId: string): PickState {
  if (!unit) return 'gone';
  if (unit.bookingId === dealId) return 'held';
  return unitBlockedBy(unit, dealId) ? 'taken' : 'free';
}

/**
 * The hold to write when a deal's stage or unit list changes.
 *
 * `release` is deliberately NOT "every unit pointing at this deal". Only a unit this mechanism
 * reserved (`HOLD_STATUS`) is given back. A `sold` unit must never be freed by a stage move: the
 * sale happened. Neither must a `booked` one: that is the Bookings page's doing, and its own
 * Cancel is what releases it. Handing either back to the available list because somebody dragged
 * a card is the kind of fault that is discovered by a second customer being shown the room.
 */
export function holdPlan(
  deal: DealStageState & { id: string },
  pickedIds: string[],
  currentlyHeld: UnitState[],
): { hold: string[]; release: string[] } {
  const shouldHold = holdsUnits(deal) ? pickedIds : [];
  const mine = currentlyHeld.filter((u) => u.bookingId === deal.id);
  return {
    hold: shouldHold.filter((id) => !mine.some((u) => u.id === id)),
    release: mine
      .filter((u) => String(u.status ?? '').toLowerCase() === HOLD_STATUS)
      .filter((u) => !shouldHold.includes(u.id))
      .map((u) => u.id),
  };
}

/**
 * Which units a deal may choose from, as a Prisma `where`.
 *
 * Available ones, plus the ones this deal already holds — without the second half, editing a deal
 * that has already taken a room would show that room as gone and silently drop it on save.
 *
 * Shared with the Convert to Sold Deal wizard, which asks the same question. Two copies of this
 * filter is how a unit appears in one picker and not the other.
 */
export function pickableUnitWhere(project: string, dealId: string) {
  return { project, OR: [{ status: AVAILABLE_STATUS }, { bookingId: dealId }] };
}

// ─── everything else that writes a unit's status ──────────────────────────────
//
// The hold above is one writer of `Unit.status`. There are four more, and none of them knew a
// deal could be holding the room: the Mango unit feed, the pasted price-list sheet, the Price
// List edit dialog, and Cancel on the Bookings page. Their rules are here, next to the hold's,
// so the next writer is written against all of them.

/** A unit that was sold. Nothing automatic may undo it. */
export const SOLD_STATUS = 'sold';

/** What the Bookings page writes when a booking is created with a unit from the master list. */
export const BOOKED_STATUS = 'booked';

/**
 * Weakest to strongest. Something that does not know who holds a unit - a feed, a pasted sheet -
 * may move a held unit UP this ladder and never down it.
 */
export const STATUS_LADDER = [AVAILABLE_STATUS, HOLD_STATUS, BOOKED_STATUS, SOLD_STATUS];

const rung = (status: unknown) => STATUS_LADDER.indexOf(String(status ?? '').trim().toLowerCase());

/** A feed's status cell as the rules want it: trimmed, lower-cased, null when it says nothing. */
export function feedStatusOf(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  return String(v).trim().toLowerCase() || null;
}

/**
 * Would this feed row take a unit that a deal holds DOWN the ladder?
 *
 * The one case in which the holder has to be looked up, so it is asked first: nearly every row
 * of a feed is a unit nobody holds, or says what the unit already is.
 *
 * A status that is not on the ladder is neither refused nor protected. A feed may know a word
 * this system does not ("transferred"), and guessing where it ranks would be inventing a rule.
 */
export function feedLowersHeldUnit(unit: UnitState | null | undefined, incoming: string | null): boolean {
  if (!unit?.bookingId || incoming === null) return false;
  const from = rung(unit.status);
  const to = rung(incoming);
  return from >= 0 && to >= 0 && to < from;
}

export interface HolderState {
  status: string;
  deletedAt?: Date | null;
  isLost?: boolean | null;
}

/**
 * Is the deal a unit points at still a reason to keep the unit?
 *
 * A deleted deal, a cancelled one and one at a lost stage hold nothing. Cancel deliberately
 * leaves a SOLD unit pointing at its deal (`cancelReleaseWhere`), and deleting a deal leaves a
 * booked one. Without this those units could never be put back by the sheet that says they are
 * free again.
 */
export function holderIsLive(holder: HolderState | null | undefined): boolean {
  if (!holder || holder.deletedAt || holder.isLost) return false;
  return holder.status !== 'cancelled';
}

export interface FeedUnitWrite {
  /**
   * What to merge into the unit update. No `status` = leave the status as it is. `bookingId:
   * null` = the unit pointed at a deal that holds nothing, and the link goes with the status.
   */
  data: { status?: string; bookingId?: null };
  /** The feed asked to lower a unit a live deal holds, and was not allowed to. Counted and shown. */
  kept: boolean;
}

/**
 * What a unit feed may write to one unit's status.
 *
 * Both feeds used to write `status: row.status ?? 'available'` over every unit they matched. A
 * feed does not know about this system's holds, so:
 *
 *     a row with no status       reset a sold or booked room to available
 *     a deal holding A-1204      had it put back on the available list by the next sync, with
 *                                `bookingId` still pointing at the deal - shown as free on the
 *                                Price List, refused to every other deal, and never released,
 *                                because a release only takes back what is still `reserved`
 *
 *   new unit                     what the feed says, else available
 *   the feed says nothing        the status is left alone
 *   nobody holds the unit        what the feed says - it is the source for those
 *   a live deal holds it         up the ladder only; a step down is refused and counted
 *   the deal holds nothing now   what the feed says, and the dead link is cleared with it
 */
export function feedUnitWrite(
  unit: UnitState | null | undefined,
  incoming: string | null,
  holderLive: boolean,
): FeedUnitWrite {
  if (!unit) return { data: { status: incoming ?? AVAILABLE_STATUS }, kept: false };
  if (incoming === null) return { data: {}, kept: false };
  if (!feedLowersHeldUnit(unit, incoming)) return { data: { status: incoming }, kept: false };
  if (holderLive) return { data: {}, kept: true };
  return { data: { status: incoming, bookingId: null }, kept: false };
}

/**
 * The units a cancelled booking gives back, as a Prisma `where`.
 *
 * It used to be every unit pointing at the booking. A deal that had been through Convert to Sold
 * has a `sold` unit, and one click on Cancel - a dialog with a reason field and nothing else -
 * put a sold room back on the available list.
 *
 * A sold unit stays sold and stays pointing at the deal. Putting it back is a decision about the
 * room, and it is made on the room: the Price List edit, by a manager (`manualEditClearsLink`).
 */
export function cancelReleaseWhere(dealId: string) {
  return { bookingId: dealId, status: { not: SOLD_STATUS } };
}

/**
 * A unit somebody marks available BY HAND has no holder.
 *
 * The edit used to write the status and leave `bookingId` behind: a room shown as available that
 * no deal could take ("already held by another deal") and no release would ever clear. A person
 * with the right to edit the price list saying "this room is free" is the one statement about a
 * unit this system should take at its word.
 */
export function manualEditClearsLink(unit: UnitState, nextStatus: unknown): boolean {
  return !!unit.bookingId && feedStatusOf(nextStatus) === AVAILABLE_STATUS;
}

/**
 * Why a hand edit of a unit's status must not be applied - or null when it may.
 *
 * The Price List edit dialog sent the WHOLE form on every save, status included, as it was when
 * the dialog opened. A manager opened A-1204 while it was available; a deal reached Holding and
 * reserved it; the manager changed the price and saved. "available" went back over the hold, and
 * because a unit marked available by hand is released (`manualEditClearsLink`), the deal lost the
 * room and the audit log recorded it as a decision.
 *
 * The dialog now sends the status only when it was changed, with the status it was changed FROM.
 * If the unit is no longer at that status, somebody else moved it in between, and the person is
 * told rather than overruled. An edit that sends no `expectedStatus` (an older tab, the API) is
 * applied as before - this protects the screen that caused it without breaking anything else.
 */
export function staleUnitEdit(current: unknown, expected: unknown): string | null {
  if (expected === undefined || expected === null || expected === '') return null;
  const now = feedStatusOf(current) ?? AVAILABLE_STATUS;
  const then = feedStatusOf(expected) ?? AVAILABLE_STATUS;
  if (now === then) return null;
  return `This unit changed while it was open - it is now ${now}, not ${then}. Close it and open it again.`;
}

/**
 * A unit nobody has, as a Prisma `where` on one unit: no holder, and available.
 *
 * The same two conditions the hold asks for before it takes a unit. A write filtered by this
 * changes one row or none, and "none" means somebody else got there first.
 */
export function freeUnitWhere(unitId: string) {
  return { id: unitId, bookingId: null, status: AVAILABLE_STATUS };
}

/** Said when the unit was free at the check and taken by the time of the write. */
export const UNIT_JUST_TAKEN = 'This unit was taken a moment ago - choose another one';

/**
 * Why a NEW booking may not take this unit - or null when it may.
 *
 * Creating a booking with a unit from the master list wrote `booked` and the new booking's id
 * over whatever the unit was, and swallowed any error. The page lists only available units, so
 * it looked safe; but the list is read when the dialog opens and the write happens when Save is
 * pressed. A unit another deal reserved, or another booking took, in between was simply taken
 * over: the first holder's link overwritten, with nothing on any screen to say so.
 *
 * "Is it taken" is `unitBlockedBy`, the rule the deal picker and Convert to Sold already ask -
 * a new booking has no id of its own, so any holder at all is somebody else. On top of that a
 * booking takes only a unit that is plainly available, which is what the hold requires too: a
 * status this system does not know ("transferred") is not an invitation.
 */
export function newBookingUnitRefusal(unit: UnitState | null | undefined): string | null {
  if (!unit) return 'That unit could not be found - choose it again from the list';
  const blocked = unitBlockedBy(unit, '');
  if (blocked) return blocked;
  const status = feedStatusOf(unit.status);
  if (status !== AVAILABLE_STATUS) return `This unit is marked ${status ?? 'unknown'} and cannot be booked`;
  return null;
}
