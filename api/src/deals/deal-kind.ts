import { round2, sumMoney } from '../common/money';

/**
 * Rental as a kind of deal (owner question A2, decided 2026-10-08).
 *
 * Three answers were needed, and this file is the only place that holds them:
 *
 *   1. THE BASIS is the total contract rent — monthly rent x the number of months — not a sale
 *      price, which a rental does not have.
 *
 *   2. THE RATE stays 8%, the same figure the agency already earns on a sale. That is not laziness:
 *      the market norm for a letting fee is "one month's rent", and one month of a twelve-month
 *      lease is 1/12 = 8.33%. So 8% of the contract is both consistent with the existing rule and
 *      roughly what the market expects, and no new rate has to be maintained.
 *
 *   3. IT DOES NOT COUNT AS SALES. This is the answer that mattered most. A lease at 30,000 a month
 *      for a year is 360,000; an outright sale is several million. Adding the two together breaks
 *      every sales target, every month-on-month comparison and every ranking of sellers — and it
 *      breaks them in a way that cannot be undone later, because the historical KPIs would already
 *      be mixed. Rental value is therefore reported BESIDE sales value, never inside it, and anyone
 *      who wants the combined figure can add two numbers that are each still meaningful.
 *
 * ── Settled: terms other than twelve months ───────────────────────────────────
 *
 * A contract that is NOT twelve months is charged 8% of its total rent like any other, so a 6-month
 * lease yields about half a month's rent and a 3-year lease about two and a half months'. That is
 * the consistent reading of "8% of the contract", and it is what `rentalCommissionBasis` does.
 *
 * The alternative was to pin the fee at exactly one month's rent whatever the term. The owner chose
 * 8% of the contract (2026-10-08), explicitly to avoid changing a commission rule that had already
 * gone live earlier the same day. So this is a decision, not a default that nobody got to: do not
 * "fix" it toward one-month without asking. If it is ever revisited it is still a one-line change
 * here and nowhere else, which is the reason this file exists.
 */

export const DEAL_TYPES = ['sale', 'rental'] as const;
export type DealType = (typeof DEAL_TYPES)[number];

export const DEAL_TYPE_LABEL: Record<DealType, string> = {
  sale: 'Sale',
  rental: 'Rental',
};

/** The agency rate on a rental, in percent — see (2) in the header for why it is the sale rate. */
export const RENTAL_COMMISSION_PCT = 8;

export type DealKindFields = {
  dealType?: string | null;
  sellingPrice?: number | null;
  discount?: number | null;
  rentMonthly?: number | null;
  rentMonths?: number | null;
};

/**
 * Anything not explicitly marked `rental` is a sale. Every row that existed before this change has
 * no deal type, and every one of them was a sale, so the default must read that way rather than
 * leaving a third "unknown" state for each report to handle.
 */
export function dealTypeOf(deal: DealKindFields | null | undefined): DealType {
  return String(deal?.dealType ?? '').trim() === 'rental' ? 'rental' : 'sale';
}

export function isRental(deal: DealKindFields | null | undefined): boolean {
  return dealTypeOf(deal) === 'rental';
}

/**
 * Total rent over the whole contract. A missing month count is NOT assumed to be twelve: a contract
 * whose term nobody entered is worth 0 until someone says otherwise, because inventing a term would
 * invent commission.
 */
export function rentalContractValue(deal: DealKindFields | null | undefined): number {
  if (!isRental(deal)) return 0;
  const monthly = Number(deal?.rentMonthly);
  const months = Number(deal?.rentMonths);
  if (!Number.isFinite(monthly) || !Number.isFinite(months)) return 0;
  if (monthly <= 0 || months <= 0) return 0;
  return round2(round2(monthly) * Math.floor(months));
}

/** What the agency's rate is applied to on a rental deal. */
export function rentalCommissionBasis(deal: DealKindFields | null | undefined): number {
  return rentalContractValue(deal);
}

/** Sale price less discount — the figure five places in deals.service have used all along. */
export function saleContractValue(deal: DealKindFields | null | undefined): number {
  return round2(round2(deal?.sellingPrice ?? 0) - round2(deal?.discount ?? 0));
}

/**
 * What this deal is worth in its OWN terms: a sale's net sale price, a rental's total contract rent.
 * This is the figure for the deal's own card and row — a rental showing a blank value would read as
 * a data problem — and it is never summed together with sale values. For totals use
 * `salesValueOf` / `rentalValueOf`, which keep the two apart.
 */
export function contractValueOf(deal: DealKindFields | null | undefined): number {
  return isRental(deal) ? rentalContractValue(deal) : saleContractValue(deal);
}

/** The deal's contribution to a SALES total. A rental contributes nothing — see (3) in the header. */
export function salesValueOf(deal: DealKindFields | null | undefined): number {
  return isRental(deal) ? 0 : saleContractValue(deal);
}

/** The deal's contribution to a RENTAL total. A sale contributes nothing. */
export function rentalValueOf(deal: DealKindFields | null | undefined): number {
  return isRental(deal) ? rentalContractValue(deal) : 0;
}

/**
 * The pair of totals every report shows from here on: never one mixed number, and never a sales
 * figure that quietly includes leases. Each is rounded per entry before being added (see
 * common/money.ts for why).
 */
export type ValueSplit = { salesValue: number; rentalValue: number; rentalDeals: number };

export function splitValues(deals: readonly DealKindFields[]): ValueSplit {
  return {
    salesValue: sumMoney(deals.map(salesValueOf)),
    rentalValue: sumMoney(deals.map(rentalValueOf)),
    rentalDeals: deals.filter(isRental).length,
  };
}

/**
 * The same split for rows that already carry their own `value` — a deal card or a Closed Deals row,
 * where `value` is this deal's `contractValueOf`. It exists so those callers do not re-write
 * "rental means skip the sales total" a second time; that rule lives here and only here.
 */
export type ValuedRow = { dealType?: string | null; value?: number | null };

export function splitContractValues(rows: readonly ValuedRow[]): ValueSplit {
  const rental = rows.filter((r) => dealTypeOf(r) === 'rental');
  return {
    salesValue: sumMoney(rows.filter((r) => dealTypeOf(r) !== 'rental').map((r) => r.value ?? 0)),
    rentalValue: sumMoney(rental.map((r) => r.value ?? 0)),
    rentalDeals: rental.length,
  };
}
