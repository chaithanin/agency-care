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
