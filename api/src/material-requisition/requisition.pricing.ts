/**
 * Marketing Materials Requisition — price, VAT and totals (phase P3) — pure rules.
 *
 * Money is whole SATANG (integer) all the way through; a baht figure is only produced at the edge.
 * Floating point is never used for an amount: 0.07 × 1200 is not exactly 84 in a double, and a bill
 * that is a satang out is a bill somebody has to explain.
 *
 * ── The rules (owner, 2026-12-10) ────────────────────────────────────────────
 *   Free      all amounts are zero.
 *   Paid      each item has a unit price, entered either WITHOUT VAT or WITH VAT (`includesVat`).
 *             The VAT rate is a setting (default 7%) and is copied onto the request when it is sent,
 *             so changing the setting later never changes a request already priced.
 *             An item can be marked "no VAT" (`vatApplicable = false`): its VAT is zero whatever the rate.
 *   Rounding  half-up to the satang, per LINE: the unit price without VAT is rounded once, the line is
 *             that × quantity, the line's VAT is rounded once, and the totals are sums of lines.
 *             (So a total never disagrees with the lines printed above it.)
 *   Who       the server computes it from the prices in the database; no amount is ever accepted from a client.
 */

export const DEFAULT_VAT_RATE = '7.00';
export const MAX_VAT_RATE_PERCENT = 100;

/** Parse "1234.56" / 1234.56 to satang, exactly. Refuses more than 2 decimals and negatives. */
export function toSatang(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const text = typeof v === 'number' ? (Number.isFinite(v) ? v.toFixed(6) : '') : String(v).trim();
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(text);
  if (!m) return null;
  const frac = (m[2] ?? '').padEnd(6, '0');
  // two decimals only: anything finer than a satang in a PRICE is an error, not something to round away
  if (/[1-9]/.test(frac.slice(2))) return null;
  return Number(m[1]) * 100 + Number(frac.slice(0, 2));
}

/** satang → "1234.56" (what NUMERIC(14,2) takes and what JSON carries) */
export function fromSatang(s: number): string {
  const sign = s < 0 ? '-' : '';
  const a = Math.abs(Math.round(s));
  return `${sign}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}

/** VAT rate as basis points of a percent (7.00% → 700). Refuses negatives, > 100%, more than 2 decimals. */
export function parseVatRate(v: unknown): number | null {
  const s = toSatang(v); // same shape: up to two decimals
  if (s === null || s > MAX_VAT_RATE_PERCENT * 100) return null;
  return s;
}

/** round(a * b / d) half-up, for non-negative integers, without leaving integer arithmetic */
function mulDivHalfUp(a: number, b: number, d: number): number {
  const n = BigInt(a) * BigInt(b);
  const den = BigInt(d);
  return Number((n * 2n + den) / (den * 2n));
}

export interface PriceableItem {
  pricingType: 'FREE' | 'PAID';
  /** satang, as entered */
  unitPrice: number | null;
  includesVat: boolean;
  vatApplicable: boolean;
}

/** unit price WITHOUT VAT, in satang */
export function unitPriceExVat(item: PriceableItem, vatBp: number): number {
  if (item.pricingType !== 'PAID') return 0;
  const p = item.unitPrice ?? 0;
  if (!item.includesVat || !item.vatApplicable) return p; // a price with "no VAT" is the same with or without
  return mulDivHalfUp(p, 10_000, 10_000 + vatBp);
}

export interface PricedLine { unitExVat: number; lineExVat: number; lineVat: number }

export function priceLine(item: PriceableItem, qty: number, vatBp: number): PricedLine {
  if (!Number.isInteger(qty) || qty < 0) throw new RangeError('qty must be a whole number, zero or more');
  const unitExVat = unitPriceExVat(item, vatBp);
  const lineExVat = unitExVat * qty;
  const lineVat = item.pricingType === 'PAID' && item.vatApplicable ? mulDivHalfUp(lineExVat, vatBp, 10_000) : 0;
  return { unitExVat, lineExVat, lineVat };
}

export interface RequestTotals { subtotalExVat: number; vatAmount: number; grandTotal: number }

export function priceRequest(lines: { item: PriceableItem; qty: number }[], vatBp: number): { lines: PricedLine[]; totals: RequestTotals } {
  const priced = lines.map((l) => priceLine(l.item, l.qty, vatBp));
  const subtotalExVat = priced.reduce((n, l) => n + l.lineExVat, 0);
  const vatAmount = priced.reduce((n, l) => n + l.lineVat, 0);
  return { lines: priced, totals: { subtotalExVat, vatAmount, grandTotal: subtotalExVat + vatAmount } };
}

/** What is owed once payments are in: positive = still to pay, negative = overpaid. */
export const balanceDue = (grandTotal: number, paid: number) => grandTotal - paid;

export type PaymentStatus = 'NA' | 'UNPAID' | 'PARTIAL' | 'PAID' | 'REFUNDED';

/**
 * Derived from the money, never typed in. `paid` = payments minus refunds, in satang.
 * Free requests are `NA`. Everything refunded after something was paid is `REFUNDED`.
 */
export function paymentStatusOf(requestType: 'FREE' | 'PAID', grandTotal: number, paid: number, everPaid: boolean): PaymentStatus {
  if (requestType !== 'PAID' || grandTotal <= 0) return 'NA';
  if (paid >= grandTotal) return 'PAID';
  if (paid > 0) return 'PARTIAL';
  return everPaid ? 'REFUNDED' : 'UNPAID';
}

/**
 * A line re-priced at a NEW quantity from the unit price that was frozen when the request was sent
 * (used when an approver lowers a quantity): the catalogue's present price and the present rate play no part.
 */
export function repriceLine(unitExVat: number, vatApplicable: boolean, qty: number, vatBp: number): { lineExVat: number; lineVat: number } {
  if (!Number.isInteger(qty) || qty < 0) throw new RangeError('qty must be a whole number, zero or more');
  const lineExVat = unitExVat * qty;
  return { lineExVat, lineVat: vatApplicable ? mulDivHalfUp(lineExVat, vatBp, 10_000) : 0 };
}
