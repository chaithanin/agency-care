/**
 * What "merging" promotions means (owner question A6, decided 2026-10-08).
 *
 * A deal can match several of its agency's live promotions at once, and until now every matching
 * line was simply ADDED to the promotion value. That is stacking by default, and stacking is how a
 * margin leaks without anyone deciding to give it away.
 *
 * The rule is now: **the customer gets the best one, promotions do not stack.** One rule, auditable,
 * and the sentence a salesperson can say out loud. The alternative — stacking — cannot be stated in
 * one rule at all, because it immediately needs three more answers: a cap, an order, and whether
 * each later promotion applies to the list price or to what is left after the previous one. Those
 * are three places for money to go missing.
 *
 * It is also the reversible direction. Opening stacking later is a switch per promotion
 * (`stackable`); closing it later would mean taking back a discount a customer already had.
 *
 * ── What competes with what ────────────────────────────────────────────────────
 *
 * Best-of applies WITHIN a kind of benefit, not across all promotions. A price cut and a bump to the
 * agency's own commission come out of different pockets, and making them displace each other would
 * force a nonsense choice between the customer's discount and the agency's rate. So a cash-back
 * competes with a cash-back; it does not compete with an extra-commission.
 *
 * ── When we do NOT displace anything ──────────────────────────────────────────
 *
 * Only lines we can positively identify as the same benefit compete. A promotion type nobody has
 * mapped, and `custom` (which "varies, so it is asked each time"), compete with nothing and keep
 * today's behaviour. Being unsure is a reason to leave a line alone, not to silence it.
 *
 * The deal's own `cashback` is likewise never in the contest: it is a term the customer negotiated
 * on this deal, not a campaign. If it competed, publishing a promotion could quietly cancel a
 * cashback someone had already agreed to.
 */

export type StackingLine = {
  /** `deal.cashback`, `agency_promotion:<id>`, `manual`, `backfill` — see commission.rules.ts. */
  source: string;
  label: string;
  amount: number;
  /** Set on the promotion master. Default false: a stackable promotion is a deliberate exception. */
  stackable?: boolean | null;
  promotionId?: string | null;
  promotionType?: string | null;
};

/** The line that beat this one, kept so the breakdown can say so in words. */
export type Displacement = { label: string; amount: number };

/**
 * Which pocket each promotion type comes out of. Two lines compete only when they land on the same
 * group — see the header for why a price cut must not displace a commission bump.
 */
export const BENEFIT_GROUP: Record<string, string> = {
  // money back to the customer — reduces what they effectively pay
  cash_back: 'price_cut',
  cashback: 'price_cut',
  discount: 'price_cut',
  free_gift: 'price_cut',
  // changes the agency's own commission rate
  additional_commission: 'agency_rate',
  fixed_commission: 'agency_rate',
  // a lump sum to the agency on top of its commission
  cash_bonus: 'agency_cash',
  // goods and services rather than money
  marketing_support: 'in_kind',
  special_unit: 'in_kind',
  // `custom` is deliberately absent: it varies per promotion, so it competes with nothing.
};

/** Only lines from a promotion master, of a mapped type, are in any contest. */
export function benefitGroupOf(line: Pick<StackingLine, 'source' | 'promotionType'>): string | null {
  if (!line.source.startsWith('agency_promotion:')) return null; // a deal term, not a campaign
  const type = String(line.promotionType ?? '').trim();
  return BENEFIT_GROUP[type] ?? null;
}

/**
 * Decide which lines lose. Returns one entry per displaced line, keyed by its `source`, naming the
 * line that beat it — the caller excludes it and shows the sentence.
 *
 * Within a group the largest amount wins, because within one group a larger number is unambiguously
 * the better offer (more money back, a higher rate, a bigger bonus). Ties are broken by `source` so
 * the same inputs always give the same winner; a figure that flips between two page loads is a bug
 * even when both answers are defensible.
 */
export function applyStacking(lines: readonly StackingLine[]): Map<string, Displacement> {
  const groups = new Map<string, StackingLine[]>();
  for (const l of lines) {
    const g = benefitGroupOf(l);
    if (!g) continue;
    if (l.stackable === true) continue; // an explicit exception — always counted, never displaces
    if (!(Number(l.amount) > 0)) continue; // a zero line gives nothing up and takes nothing away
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

/** The sentence stored on the losing line, so a reader six months later knows what happened. */
export function displacedReason(by: Displacement): string {
  return `Promotions do not stack — a better offer applies (${by.label})`;
}
