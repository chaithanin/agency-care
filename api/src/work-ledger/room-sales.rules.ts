/**
 * The rooms that were sold, cancelled, put on hold and given up, one row a room (owner, 2026-12-08:
 * "which unit we sold, holding, cancel reservation, and by which seller, show project name and room
 * number, size, price").
 *
 * Sold and cancelled are Mango's, by the rule of CRM 360's Deals Closed. Hold and reservation come from
 * Booking and from the deal board. Mango has no size and no agency on a room, so the size comes from
 * the same room in Booking, and the agency from our own deal on that room, or from Booking.
 */
import { normaliseKey, dealUnitKeysIn, projectsAgree } from '../integrations/mango-re/deal-match.rules';
import type { MangoSaleRow } from '../integrations/mango-re/mango-sales.rules';

export type RoomRowState = 'sold' | 'cancelled' | 'reserved' | 'on_hold' | 'reservation_cancelled' | 'hold_released';

export interface RoomRow {
  id: string;
  state: RoomRowState;
  /** yyyy-mm-dd, Bangkok. */
  date: string | null;
  /** `room` is how the page shows it ("B · 320"); the two parts are for matching another system's room. */
  project: string; room: string; building: string | null; roomNo: string | null;
  size: number | null; type: string | null; value: number | null;
  /** The seller's account, when the name is one of our people. */
  userId: string | null; seller: string;
  /**
   * The closer on our own deal for this room (2026-12-10: "show the seller and the closer, which is
   * which"). Mango and Booking name no closer, so it is known only when the room has our deal and the
   * deal names one; null otherwise, and the page says it was not recorded.
   */
  closerUserId: string | null; closer: string | null;
  agencyId: string | null; agency: string | null;
  customer: string | null; number: string | null;
  source: 'mango' | 'booking' | 'board';
  /** Our deal, when there is one. */
  bookingId: string | null;
  /** The room in Booking. */
  url: string | null;
  /** A sale and a cancellation of the same room by the same customer: the contract was made again. */
  again: boolean;
  units: number;
}

/**
 * The sales whose room the SAME customer also cancelled, and the cancellations whose room the same
 * customer has again. In November 2026 many of the 28 cancellations were this: the contract was made
 * again under a new number, and a reader saw a cancelled sale beside a new one. The counts keep them,
 * because Mango and CRM 360 do; the row says what happened.
 */
export function madeAgain(rows: readonly MangoSaleRow[]): Set<string> {
  const groups = new Map<string, MangoSaleRow[]>();
  for (const r of rows) {
    const unit = r.unitCode || `${normaliseKey(r.projectName)}|${normaliseKey(r.building)}|${normaliseKey(r.room)}`;
    const who = r.customerCode || r.customerName?.trim().toLowerCase();
    if (!who || !normaliseKey(unit)) continue;
    const k = `${r.maincode}|${unit}|${who}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const out = new Set<string>();
  for (const g of groups.values()) {
    if (g.some((r) => r.cancelled) && g.some((r) => !r.cancelled)) for (const r of g) out.add(`${r.maincode}|${r.docno}`);
  }
  return out;
}

/** The deals that could be about one of these rooms, so a whole deal board is not matched room by room. */
export function dealsNear<D extends { unit?: string | null; projectName?: string | null; bookingNo?: string | null }>(
  deals: readonly D[], rows: readonly { building?: string | null; room?: string | null; unitCode?: string | null; contractNumber?: string | null; bookNumber?: string | null }[],
): D[] {
  const numbers = new Set<string>();
  const papers = new Set<string>();
  for (const r of rows) {
    for (const n of String(r.room ?? r.unitCode ?? '').match(/\d+/g) ?? []) numbers.add(n);
    for (const v of [r.contractNumber, r.bookNumber]) { const k = normaliseKey(v); if (k) papers.add(k); }
  }
  return deals.filter((d) => papers.has(normaliseKey(d.bookingNo)) || (String(d.unit ?? '').match(/\d+/g) ?? []).some((n) => numbers.has(n)));
}

/** Whether a deal and a Booking room are the same room: the project agrees and one key is shared. */
export function sameRoom(deal: { project?: string | null; unit?: string | null }, room: { project: string; building: string | null; room: string }): boolean {
  if (!deal.unit || !projectsAgree(deal.project, room.project)) return false;
  const n = normaliseKey(room.room);
  const b = normaliseKey(room.building);
  const keys = new Set(dealUnitKeysIn(deal.unit, deal.project));
  return !!n && (keys.has(n) || (!!b && keys.has(`${b}${n}`)));
}
