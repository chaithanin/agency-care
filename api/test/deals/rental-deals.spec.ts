import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  DEAL_TYPES, RENTAL_COMMISSION_PCT, contractValueOf, dealTypeOf, isRental, rentalCommissionBasis,
  rentalContractValue, rentalValueOf, salesValueOf, splitContractValues, splitValues,
} from '../../src/deals/deal-kind';
import { basisAmount, defaultBasisFor, entryAmount } from '../../src/commission/commission.rules';

/**
 * Rental as a kind of deal (owner question A2, decided 2026-10-08). Three answers:
 *
 *   1. the basis is the TOTAL CONTRACT RENT — a rental has no sale price;
 *   2. the rate stays 8%, because one month of a twelve-month lease is 1/12 = 8.33% and the agency
 *      already earns 8% on a sale, so no new rate has to be maintained;
 *   3. it DOES NOT COUNT AS SALES, which is the answer that mattered. A lease at 30,000 a month for
 *      a year is 360,000 against a multi-million sale. Mixing them breaks every target, every
 *      month-on-month comparison and every ranking — irreversibly, because the historical figures
 *      would already be mixed.
 */

describe('what kind of deal this is', () => {
  it('only the two kinds exist', () => {
    expect([...DEAL_TYPES]).toEqual(['sale', 'rental']);
  });

  it('anything not marked rental is a sale — including every row that predates this change', () => {
    // The default has to read this way: every existing booking has no deal type and every one of
    // them is a sale. A third "unknown" state would make each report decide for itself.
    expect(dealTypeOf({})).toBe('sale');
    expect(dealTypeOf({ dealType: null })).toBe('sale');
    expect(dealTypeOf({ dealType: '' })).toBe('sale');
    expect(dealTypeOf({ dealType: 'something_else' })).toBe('sale');
    expect(dealTypeOf(null)).toBe('sale');
    expect(dealTypeOf(undefined)).toBe('sale');
  });

  it('recognises a rental, with stray whitespace', () => {
    expect(isRental({ dealType: 'rental' })).toBe(true);
    expect(isRental({ dealType: '  rental  ' })).toBe(true);
  });
});

describe('what a lease is worth', () => {
  const lease = { dealType: 'rental', rentMonthly: 30_000, rentMonths: 12 };

  it('monthly rent times the term', () => {
    expect(rentalContractValue(lease)).toBe(360_000);
  });

  it('a term nobody entered is 0, NOT an assumed twelve months', () => {
    // Inventing a term would invent commission.
    expect(rentalContractValue({ dealType: 'rental', rentMonthly: 30_000 })).toBe(0);
    expect(rentalContractValue({ dealType: 'rental', rentMonthly: 30_000, rentMonths: null })).toBe(0);
    expect(rentalContractValue({ dealType: 'rental', rentMonths: 12 })).toBe(0);
  });

  it('nonsense is 0, never NaN spreading into a total', () => {
    expect(rentalContractValue({ dealType: 'rental', rentMonthly: -1, rentMonths: 12 })).toBe(0);
    expect(rentalContractValue({ dealType: 'rental', rentMonthly: 30_000, rentMonths: 0 })).toBe(0);
    expect(rentalContractValue({ dealType: 'rental', rentMonthly: Number.NaN, rentMonths: 12 })).toBe(0);
  });

  it('a part month is not charged — the term is whole months', () => {
    expect(rentalContractValue({ dealType: 'rental', rentMonthly: 10_000, rentMonths: 12.9 })).toBe(120_000);
  });

  it('a sale has no contract rent', () => {
    expect(rentalContractValue({ sellingPrice: 5_000_000 })).toBe(0);
  });
});

describe('the rate, and why it is still 8%', () => {
  it('8% of a twelve-month lease is about one month of it', () => {
    // The market norm for a letting fee is one month's rent; 1/12 is 8.33%, and the agency rate is
    // already 8%. So 8% of the contract is 96% of a month — close enough to need no new rate, and
    // stated as "about", not "exactly", because it is not exactly.
    const monthly = 30_000;
    const contract = rentalContractValue({ dealType: 'rental', rentMonthly: monthly, rentMonths: 12 });
    const fee = entryAmount({ basisAmount: contract, ratePct: RENTAL_COMMISSION_PCT });
    expect(fee).toBe(28_800);
    expect(fee / monthly).toBeCloseTo(0.96, 2);
  });

  it('a shorter or longer term is charged the same percentage of its own contract', () => {
    // The consistent reading of "8% of the contract": a 6-month lease yields about half a month's
    // rent, a 3-year lease about two and a half months'. The owner CHOSE this over pinning the fee
    // at one month's rent (2026-10-08), to avoid changing a commission rule that had gone live the
    // same day — so these two figures are a decision, not an accident of the implementation.
    const six = rentalCommissionBasis({ dealType: 'rental', rentMonthly: 30_000, rentMonths: 6 });
    const three = rentalCommissionBasis({ dealType: 'rental', rentMonthly: 30_000, rentMonths: 36 });
    expect(entryAmount({ basisAmount: six, ratePct: RENTAL_COMMISSION_PCT })).toBe(14_400);
    expect(entryAmount({ basisAmount: three, ratePct: RENTAL_COMMISSION_PCT })).toBe(86_400);
  });

  it('the rate is the sale rate, not a second number to maintain', () => {
    expect(RENTAL_COMMISSION_PCT).toBe(8);
  });
});

describe('a rental is never inside a sales figure', () => {
  const lease = { dealType: 'rental', rentMonthly: 30_000, rentMonths: 12 };
  const sale = { sellingPrice: 5_000_000, discount: 200_000 };

  it('a lease contributes nothing to sales', () => {
    expect(salesValueOf(lease)).toBe(0);
  });

  it('a sale contributes nothing to rental', () => {
    expect(rentalValueOf(sale)).toBe(0);
  });

  it('a sale still reports exactly what it always did', () => {
    expect(salesValueOf(sale)).toBe(4_800_000);
    expect(contractValueOf(sale)).toBe(4_800_000);
  });

  it("the card shows a lease's own value, so it is not blank", () => {
    expect(contractValueOf(lease)).toBe(360_000);
  });

  it('a mixed book splits into two figures that are each still meaningful', () => {
    const split = splitValues([sale, lease, { sellingPrice: 1_000_000 }]);
    expect(split).toEqual({ salesValue: 5_800_000, rentalValue: 360_000, rentalDeals: 1 });
    // and nothing in the system adds them together
    expect(split.salesValue).not.toBe(6_160_000);
  });

  it('a book with no rentals is unchanged in every figure', () => {
    expect(splitValues([sale, { sellingPrice: 1_000_000 }]))
      .toEqual({ salesValue: 5_800_000, rentalValue: 0, rentalDeals: 0 });
  });

  it('an empty list is zeroes, not NaN', () => {
    expect(splitValues([])).toEqual({ salesValue: 0, rentalValue: 0, rentalDeals: 0 });
  });

  it('the already-valued split agrees with the raw one', () => {
    // Deal cards and Closed Deals rows carry their own `value`; the rule must not be rewritten for
    // them, so both entry points have to give the same answer for the same book.
    const rows = [
      { dealType: 'sale', value: contractValueOf(sale) },
      { dealType: 'rental', value: contractValueOf(lease) },
    ];
    expect(splitContractValues(rows)).toEqual(splitValues([sale, lease]));
  });

  it('a row with no value counts as 0 rather than breaking the total', () => {
    expect(splitContractValues([{ dealType: 'rental' }, { value: 100 }]))
      .toEqual({ salesValue: 100, rentalValue: 0, rentalDeals: 1 });
  });
});

describe('the commission basis a rental is paid on', () => {
  const lease = { dealType: 'rental', rentMonthly: 30_000, rentMonths: 12 };

  it('an agency on a rental is paid on the whole lease, not a Net Price it has not got', () => {
    expect(defaultBasisFor('agency', 'rental')).toBe('rental_contract');
    expect(basisAmount('rental_contract', { deal: lease })).toBe(360_000);
  });

  it('an agent is still paid out of the agency commission — the one basis that does not change', () => {
    expect(defaultBasisFor('agent', 'rental')).toBe('agency_commission');
    expect(defaultBasisFor('agent', 'sale')).toBe('agency_commission');
  });

  it('a sale keeps every default it had', () => {
    expect(defaultBasisFor('agency', 'sale')).toBe('net_price');
    expect(defaultBasisFor('agency', null)).toBe('net_price');
    expect(defaultBasisFor('seller', undefined)).toBe('net_price');
  });

  it('the rental basis is 0 on a sale, so it can never pay twice', () => {
    expect(basisAmount('rental_contract', { deal: { sellingPrice: 5_000_000 } })).toBe(0);
  });

  it('a lease with no term gives a basis of 0, not a guess', () => {
    expect(basisAmount('rental_contract', { deal: { dealType: 'rental', rentMonthly: 30_000 } })).toBe(0);
  });
});

describe('no sales total was left adding raw prices', () => {
  const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

  it('the agency performance figure goes through the splitter', () => {
    const src = SRC('agency', 'agency.service.ts');
    // Since 2026-12-10 through agency-master.rules `wonDealFigures`, which the Master Agency list
    // counts with too - the splitter is called there, once, for both.
    expect(src).toContain('const won = wonDealFigures(await this.withProjectNames(wonDeals));');
    expect(SRC('agency', 'agency-master.rules.ts')).toContain('const { salesValue, rentalValue, rentalDeals } = splitValues(deals);');
    expect(src).not.toContain('sumMoney(wonDeals.map((d) => (d.sellingPrice ?? 0) - (d.discount ?? 0)))');
  });

  it('the board and Closed Deals totals go through it too', () => {
    const src = SRC('deals', 'deals.service.ts');
    expect(src).toContain('const boardSplit = splitValues(kept);');
    expect(src).toContain('const wonSplit = splitContractValues(won);');
    expect(src).toContain('const split = splitContractValues(list);');
  });

  it('the two row-level values use the shared helper, not inline arithmetic', () => {
    const src = SRC('deals', 'deals.service.ts');
    // these two lines were `(d.sellingPrice ?? 0) - (d.discount ?? 0)` and are now kind-aware
    expect((src.match(/value: contractValueOf\(d\)/g) ?? []).length).toBe(2);
  });

  it("CRM 360's pipeline figure is a sales figure and splits too", () => {
    const src = SRC('crm360', 'crm360.service.ts');
    expect(src).toContain('const openSplit = splitValues(openDealRows);');
    expect(src).toContain('const pipelineValue = openSplit.salesValue;');
    expect(src).toContain('const rentalPipelineValue = openSplit.rentalValue;');
    // the inline sale arithmetic that fed it is gone, not left beside the new code
    expect(src).not.toContain('const value = (b: (typeof bookings)[number]) => (b.sellingPrice ?? 0) - (b.discount ?? 0);');
  });

  it('the opportunity COUNT still includes rentals', () => {
    // They are real open deals. Dropping them from the count while showing their value would be
    // the very count-vs-total mismatch crm360/opportunities.ts exists to prevent.
    const src = SRC('crm360', 'crm360.service.ts');
    expect(src).toContain('const opportunities = openDealRows.length;');
  });

  it('the commission service reads the lease columns it needs', () => {
    const src = SRC('commission', 'commission.service.ts');
    expect(src).toContain('dealType: true, rentMonthly: true, rentMonths: true');
    expect(src).toContain("defaultBasisFor('agency', deal.dealType)");
  });

  it('switching a deal between kinds is audited, because it moves money between totals', () => {
    const src = SRC('deals', 'deals.service.ts');
    // `set` is the helper that records a field in `changes`; a bare `data.dealType =` would not
    expect(src).toContain("set('dealType', dealTypeOf({ dealType: str(dto.dealType) }))");
  });

  it('the migration defaults existing rows to sale and backfills nothing else', () => {
    const src = SRC('prisma', 'prisma.service.ts');
    expect(src).toContain(`ADD COLUMN IF NOT EXISTS "deal_type" TEXT NOT NULL DEFAULT 'sale'`);
    expect(src).toContain('ADD COLUMN IF NOT EXISTS "rent_monthly" DOUBLE PRECISION');
    expect(src).toContain('ADD COLUMN IF NOT EXISTS "rent_months" INTEGER');
    // no UPDATE of bookings in this step — a rental must be entered as one before a figure moves
    expect(src).not.toMatch(/UPDATE "bookings"\s+SET "deal_type"/);
  });
});

describe('what a person sees', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

  it('the deal form offers the two kinds and the rent fields', () => {
    const src = WEB('pages', 'DealsPage.tsx');
    expect(src).toContain('label="Deal type"');
    expect(src).toContain('label="Rent / month"');
    expect(src).toContain('label="Months"');
  });

  it('switching back to a sale clears the lease rather than leaving it on the record', () => {
    const src = WEB('pages', 'DealsPage.tsx');
    expect(src).toContain("rentMonthly: form.dealType === 'rental' ? form.rentMonthly : null");
    expect(src).toContain("rentMonths: form.dealType === 'rental' ? form.rentMonths : null");
  });

  it('the rental total is shown beside the sales total, never merged into it', () => {
    const src = WEB('pages', 'DealsPage.tsx');
    expect(src).toContain('money(totals.value)');
    expect(src).toContain('money(totals.rentalValue)');
  });

  it('a company with no rentals sees no new figures at all', () => {
    // both rental displays are behind a count check
    expect(WEB('pages', 'DealsPage.tsx')).toContain('{!!totals?.rentalDeals && (');
    expect(WEB('pages', 'ClosedDealsPage.tsx')).toContain('{!!stats.rentalDeals && (');
  });

  it('the Sold Deals tile no longer calls the sales figure "Total"', () => {
    // It never included rentals; now that rentals exist, "Total value" would read as "everything".
    const src = WEB('pages', 'ClosedDealsPage.tsx');
    expect(src).toContain('label="Sales value (won)"');
    expect(src).not.toContain('label="Total value (won)"');
  });
});
