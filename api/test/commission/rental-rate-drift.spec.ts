import { BUILT_IN_DEFAULTS, effectiveAgencyRate } from '../../src/commission/agency-rate.rules';
import { RENTAL_COMMISSION_PCT, isRental } from '../../src/deals/deal-kind';
import { basisAmount, defaultBasisFor, entryAmount } from '../../src/commission/commission.rules';

/**
 * The rental rate must not drift away from the sale rate (2026-10-11).
 *
 * `RENTAL_COMMISSION_PCT = 8` is a constant in `deals/deal-kind.ts`, and the reason given for the
 * number is that it IS the sale rate: "one month of a twelve-month lease is 1/12 = 8.33%, so 8% of
 * the contract is both consistent with the existing rule and roughly what the market expects, and
 * no new rate has to be maintained."
 *
 * That reasoning only holds while the two numbers are the same. `deals/rental-deals.spec.ts` already
 * asserts `RENTAL_COMMISSION_PCT === 8`, but that is the literal on its own: change
 * `BUILT_IN_DEFAULTS.companyDefaultPct` to 10 and it still passes, while the stated justification
 * has quietly become false. This file pins the two together instead.
 *
 * ── What this file CANNOT check, and nobody should read it as checking ────────
 *
 * The rate actually in force is read from the database, not from code:
 * `CommissionSettingsService.defaults()` returns the `commission_setting` singleton row and only
 * falls back to `BUILT_IN_DEFAULTS` when that row cannot be read. An administrator changing the
 * Company default in Settings therefore changes the live rate without touching this repository, and
 * no test can see it. A green run here means "the code agrees with itself", never "the live rate is
 * 8%". Confirm the live value in Settings -> Commission.
 */

describe('the rental rate is the sale rate', () => {
  it('RENTAL_COMMISSION_PCT equals the built-in Company default', () => {
    // The guard. If you are changing one of these, change the other, or write down why they differ.
    expect(RENTAL_COMMISSION_PCT).toBe(BUILT_IN_DEFAULTS.companyDefaultPct);
  });

  it('the Freelance default is deliberately NOT the rental rate', () => {
    // Stated so the pairing above cannot be "fixed" by pointing it at the wrong default. 8 and 3
    // are two different agency types, not a range.
    expect(BUILT_IN_DEFAULTS.freelanceDefaultPct).toBe(3);
    expect(RENTAL_COMMISSION_PCT).not.toBe(BUILT_IN_DEFAULTS.freelanceDefaultPct);
  });

  it('one month of a twelve-month lease is about this rate - the stated reason still holds', () => {
    const oneMonthAsPctOfYear = 100 / 12; // 8.33
    expect(Math.abs(oneMonthAsPctOfYear - RENTAL_COMMISSION_PCT)).toBeLessThan(0.5);
  });
});

describe('the constant is a FALLBACK, not the rate every rental uses', () => {
  /**
   * Worth stating plainly, because it is easy to read the constant as "every rental is 8%".
   *
   *   commission.service.ts:  ratePct: deal.commissionPct ?? (isRental(deal) ? RENTAL_COMMISSION_PCT : null)
   *
   * `deals.service.create` prefills `commissionPct` from the AGENCY (its contract rate, or the
   * default for its type) and does so for every deal, rentals included. So the constant is only
   * reached when there is no rate on the deal at all - an agency whose type was never set, or a
   * legacy row that never went through create.
   */
  const rateFor = (deal: { dealType?: string | null; commissionPct?: number | null }) =>
    deal.commissionPct ?? (isRental(deal) ? RENTAL_COMMISSION_PCT : null);

  it('a rate on the deal wins, even on a rental', () => {
    expect(rateFor({ dealType: 'rental', commissionPct: 10 })).toBe(10);
  });

  it('a rental with no rate falls back to the constant', () => {
    expect(rateFor({ dealType: 'rental', commissionPct: null })).toBe(RENTAL_COMMISSION_PCT);
  });

  it('a SALE with no rate gets no rate - the fallback is rental-only', () => {
    expect(rateFor({ dealType: 'sale', commissionPct: null })).toBeNull();
  });

  it('a prefilled rate of 3 (Freelance agency) is kept on a rental, not overridden by 8', () => {
    // The case that would be a real money bug if the fallback were applied too eagerly.
    expect(rateFor({ dealType: 'rental', commissionPct: BUILT_IN_DEFAULTS.freelanceDefaultPct })).toBe(3);
  });

  it('a prefill from an agency on a changed default flows through to a rental', () => {
    // If an admin sets the Company default to 10, `effectiveAgencyRate` returns 10 and that is what
    // is prefilled onto the deal - so a NEW rental follows the new default and never sees the
    // constant. This is why the drift above is a documentation risk, not a silent mispricing.
    const defaults = { companyDefaultPct: 10, freelanceDefaultPct: 3 };
    const rate = effectiveAgencyRate({ agencyType: 'company', commissionRatePct: null }, defaults);
    expect(rate.ratePct).toBe(10);
    expect(rateFor({ dealType: 'rental', commissionPct: rate.ratePct })).toBe(10);
  });

  it('an agency with no type yields no prefill, which IS when the constant is reached', () => {
    const rate = effectiveAgencyRate({ agencyType: null, commissionRatePct: null }, BUILT_IN_DEFAULTS);
    expect(rate.ratePct).toBeNull();
    expect(rateFor({ dealType: 'rental', commissionPct: rate.ratePct })).toBe(RENTAL_COMMISSION_PCT);
  });
});

describe('the rate is charged on the lease, not on a Net Price', () => {
  const lease = { dealType: 'rental', rentMonthly: 30_000, rentMonths: 12 };

  it('a rental is charged on rental_contract, a sale on net_price', () => {
    expect(defaultBasisFor('agency', 'rental')).toBe('rental_contract');
    expect(defaultBasisFor('agency', 'sale')).toBe('net_price');
  });

  it('8% of a twelve-month lease is close to one month of it', () => {
    const basis = basisAmount('rental_contract', { deal: lease });
    expect(basis).toBe(360_000);
    expect(entryAmount({ basisAmount: basis, ratePct: RENTAL_COMMISSION_PCT })).toBe(28_800);
    expect(28_800).toBeLessThan(lease.rentMonthly); // just under one month's rent, as intended
  });

  it('an agent is still paid out of the agency commission on a rental', () => {
    // The one basis that does not change with the kind of deal.
    expect(defaultBasisFor('agent', 'rental')).toBe('agency_commission');
  });
});
