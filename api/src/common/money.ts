/**
 * Rounding money to satang, once (2026-10-06).
 *
 * There were three `round2` implementations and they did not agree:
 *
 *   commission/commission.rules   Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100
 *   payments/payment.rules        Math.round((n + Number.EPSILON) * 100) / 100
 *   commission/agency-rate.rules  Math.round(n * 100) / 100
 *
 * The third has no EPSILON, and that is not cosmetic. `1.005 * 100` is 100.49999999999999 in binary
 * floating point, so plain `Math.round` gives **1.00** where the other two give **1.01**. Checked,
 * not assumed: 1.005 and 1.015 both disagree. A commission reached through one path and the same
 * commission reached through the other could differ by a satang, and the two figures sit on the same
 * screen.
 *
 * They also disagreed about nothing: `round2(undefined)` was **NaN** in two of them and **0** in the
 * third. NaN stored in a money column, or rendered, is worse than a zero — it propagates through
 * every sum it touches.
 *
 * So: coerce first, then nudge by EPSILON, then round. Money in this app is a Float in several
 * columns (and Decimal in others), which is the deeper issue and a migration decision for the
 * owner; rounding consistently at every boundary is the mitigation that needs no migration.
 */

/** Round to 2 decimals. A missing or unreadable value is 0, never NaN. */
export function round2(n: unknown): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

/**
 * Sum a list of money values, rounding EACH before adding.
 *
 * Rounding the total instead lets a long list drift: twenty entries each 0.004 out add up to 0.08.
 * The commission rules already said "per entry, then summed. Never sum then round" — this is that
 * rule as a function so it cannot be followed in one place and forgotten in another.
 */
export function sumMoney(values: readonly unknown[]): number {
  return round2(values.reduce<number>((acc, v) => acc + round2(v), 0));
}
