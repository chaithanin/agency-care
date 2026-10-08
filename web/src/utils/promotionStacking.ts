/**
 * Promotions do not stack (A6, owner 2026-10-08) — the client half of the rule.
 *
 * The dialog lets a person edit the amounts and shows the resulting Net Price before they save, so
 * it has to apply the same rule the server will. That makes this a SECOND copy of a money rule,
 * which is exactly the kind of duplication that drifts, so `promotion-stacking.spec.ts` parses both
 * files and fails if the two group tables stop matching. The authority is
 * `api/src/commission/promotion-stacking.ts`, and its header explains why best-of rather than
 * stacking, and why a price cut does not compete with a commission bump.
 *
 * Keep this file a mirror. Any change belongs on the API side first.
 */

export const BENEFIT_GROUP: Record<string, string> = {
  cash_back: 'price_cut',
  cashback: 'price_cut',
  discount: 'price_cut',
  free_gift: 'price_cut',
  additional_commission: 'agency_rate',
  fixed_commission: 'agency_rate',
  cash_bonus: 'agency_cash',
  marketing_support: 'in_kind',
  special_unit: 'in_kind',
};

export type StackingLine = {
  source: string;
  label: string;
  amount: number;
  stackable?: boolean | null;
  promotionType?: string | null;
};

export type Displacement = { label: string; amount: number };

export function benefitGroupOf(line: Pick<StackingLine, 'source' | 'promotionType'>): string | null {
  if (!line.source.startsWith('agency_promotion:')) return null;
  const type = String(line.promotionType ?? '').trim();
  return BENEFIT_GROUP[type] ?? null;
}

/** Which lines lose, keyed by `source`, naming the better offer that beat each one. */
export function applyStacking(lines: readonly StackingLine[]): Map<string, Displacement> {
  const groups = new Map<string, StackingLine[]>();
  for (const l of lines) {
    const g = benefitGroupOf(l);
    if (!g) continue;
    if (l.stackable === true) continue;
    if (!(Number(l.amount) > 0)) continue;
    const bucket = groups.get(g) ?? [];
    bucket.push(l);
    groups.set(g, bucket);
  }

  const displaced = new Map<string, Displacement>();
  for (const bucket of groups.values()) {
    if (bucket.length < 2) continue;
    const best = [...bucket].sort(
      (a, b) => Number(b.amount) - Number(a.amount) || a.source.localeCompare(b.source),
    )[0];
    for (const l of bucket) {
      if (l.source === best.source) continue;
      displaced.set(l.source, { label: best.label, amount: Number(best.amount) });
    }
  }
  return displaced;
}

export function displacedReason(by: Displacement): string {
  return `Promotions do not stack — a better offer applies (${by.label})`;
}
