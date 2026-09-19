/**
 * Promotion Selling Quota rules (Baseline v1.0 · module 5) — pure functions.
 *
 * The quota is a list of real units; the dashboard is derived from Unit.status,
 * which is never copied. The one rule that must hold on the server: only an
 * Available unit may move between campaigns — a Reserved or Sold unit is locked
 * to the campaign the customer already agreed to. Decidable without a DB.
 */

export const UNIT_STATUSES = ['available', 'reserved', 'booked', 'sold'] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];

/** Only an Available unit may move to another campaign. */
export function canMoveUnit(status: string): { ok: boolean; error?: string } {
  if (status === 'available') return { ok: true };
  return { ok: false, error: `Only Available units can move between campaigns — this unit is ${status}` };
}

export interface QuotaSummary {
  total: number;
  available: number;
  reserved: number;
  booked: number;
  sold: number;
  /** units still up for grabs in this campaign */
  remaining: number;
}

/**
 * Summarise a campaign's quota from the live status of its units. Remaining =
 * Available (the ones a customer can still take); Reserved/Booked/Sold are
 * committed. Computed, never stored, so it can never drift from reality.
 */
export function summarise(unitStatuses: string[]): QuotaSummary {
  const s: QuotaSummary = { total: unitStatuses.length, available: 0, reserved: 0, booked: 0, sold: 0, remaining: 0 };
  for (const st of unitStatuses) {
    if (st === 'available') s.available++;
    else if (st === 'reserved') s.reserved++;
    else if (st === 'booked') s.booked++;
    else if (st === 'sold') s.sold++;
  }
  s.remaining = s.available;
  return s;
}
