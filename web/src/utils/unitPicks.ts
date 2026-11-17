/**
 * What the unit picker in the deal dialog shows and stores - pure, so it can be tested.
 *
 * ── Two faults this exists to prevent ───────────────────────────────────────
 *
 * 1. The picker drew only the units of the project on screen, and on any change stored exactly
 *    what it had drawn. A deal with A-1204 in one project, opened on another project to add
 *    B-301, was saved with B-301 alone: A-1204 left the deal - and was released, if the deal had
 *    been holding it - under a caption that said "1 more unit on this deal is in another project".
 *
 * 2. A unit the deal had picked early and another deal later took could not be drawn either (the
 *    list is "what this deal may take"), so it could not be removed - and the server refused
 *    every save while it was there.
 *
 * The rule that fixes both: an id is never dropped because it could not be drawn. Whatever the
 * deal lists is shown, with what is true of it, and only the person removes it.
 */

export type PickState = 'held' | 'free' | 'taken' | 'gone';

export interface PickableUnit {
  id: string;
  room: string;
  project?: string | null;
  building?: string | null;
  floor?: string | null;
  roomType?: string | null;
  size?: string | null;
  status: string;
  priceTC?: number | null;
  bookingId?: string | null;
  /** Only on a unit the deal already lists - what is true of it for THIS deal. */
  state?: PickState;
}

/**
 * Everything known about any unit id, from all the server has said so far.
 *
 * `picked` (the deal's own list, with states) wins over `listed` (what the project offers): for a
 * unit in both, the state is the more useful half and only `picked` carries it.
 */
export function knownUnits(picked: PickableUnit[], listed: PickableUnit[]): Map<string, PickableUnit> {
  const m = new Map<string, PickableUnit>();
  for (const u of listed) m.set(u.id, u);
  for (const u of picked) m.set(u.id, { ...m.get(u.id), ...u });
  return m;
}

/** The units to draw as chosen, in the order the deal lists them. */
export function chosenUnits(value: string[], known: Map<string, PickableUnit>): PickableUnit[] {
  return value.map((id) => known.get(id)).filter((u): u is PickableUnit => !!u);
}

/**
 * The ids to store after the person changes the selection.
 *
 * `next` is what the control now shows. An id in `value` that the control could not draw at all
 * (nothing is known about it yet - the list is still loading, or failed) is KEPT: it was not
 * shown, so the person cannot have removed it.
 */
export function nextUnitIds(value: string[], next: { id: string }[], known: Map<string, PickableUnit>): string[] {
  const undrawn = value.filter((id) => !known.has(id));
  const out: string[] = [];
  for (const id of [...next.map((u) => u.id), ...undrawn]) if (!out.includes(id)) out.push(id);
  return out;
}

/** The options to offer: this project's units, plus anything chosen (so the control can show it). */
export function optionsFor(listed: PickableUnit[], chosen: PickableUnit[]): PickableUnit[] {
  const out = [...listed];
  for (const u of chosen) if (!out.some((o) => o.id === u.id)) out.push(u);
  return out;
}

/** A unit's name; the project is added when it is not the one on screen. */
export function unitLabel(u: PickableUnit, onScreenProject?: string | null): string {
  const base = [u.building, u.floor, u.room].filter(Boolean).join(' · ') + (u.roomType ? ` (${u.roomType})` : '');
  const elsewhere = u.project && onScreenProject && u.project !== onScreenProject ? ` — ${u.project}` : '';
  return (base || u.id) + elsewhere;
}

/** What to say on a chosen unit that this deal cannot have, or null when there is nothing to say. */
export function pickProblem(u: PickableUnit): string | null {
  if (u.state === 'taken') return 'taken by another deal, sold or booked';
  if (u.state === 'gone') return 'no longer exists';
  return null;
}

/**
 * The line under the picker when the deal is at a holding stage.
 *
 * "Held for this deal" used to be drawn from the stage alone. A deal can be at Holding with a
 * pick it never got - somebody else reached Holding first - and the chip said held regardless.
 */
export function holdSummary(held: boolean, chosen: PickableUnit[]): { ok: boolean; text: string } {
  if (!held) return { ok: true, text: 'Units are held once the deal reaches Holding / Reservation.' };
  const notHeld = chosen.filter((u) => u.state && u.state !== 'held');
  if (!notHeld.length) {
    return { ok: true, text: 'This deal has reached Holding / Reservation, so these units are off the available list.' };
  }
  const n = notHeld.length;
  return {
    ok: false,
    text: `${n} of the units below ${n === 1 ? 'is' : 'are'} NOT held for this deal. Remove ${n === 1 ? 'it' : 'them'}, or choose another.`,
  };
}
