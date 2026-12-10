import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { round2, sumMoney } from '../../src/common/money';

/**
 * Money totals that drift, and the migration we decided NOT to do (2026-10-07).
 *
 * The owner asked about moving the Float money columns to Decimal. The drift query answered first:
 *
 *     money_rows 5,949   rows_migration_would_change 0   rows_that_would_not_fit 0
 *
 * Not one value on disk would change. So the stored numbers are not the problem — the ARITHMETIC
 * is, and that needs no migration. Converting anyway would have meant 463 code references, an API
 * response shape change (Prisma's Decimal serialises to a JSON string), and at least one silent
 * breakage already identified: `(salesNow.get(aid) ?? 0) + s.amount` in analytics.service becomes
 * STRING CONCATENATION the moment `s.amount` is a Decimal — `"01000"`, no error, wrong sales.
 *
 * What was actually wrong: eight money totals summed raw floats with no rounding at any step.
 * `sumMoney` rounds EACH value before adding, which is the rule the commission code already stated
 * — "per entry, then summed. Never sum then round" — and the rule that keeps twenty entries each
 * 0.004 out from quietly becoming 0.08.
 *
 * Left alone on purpose:
 *   - sums whose items are ALREADY rounded one by one (`commission.rules` does `round2(l.amount)`
 *     per item, so wrapping the total is equivalent — changing it would be churn);
 *   - `ai-forecast`'s regression, where rounding each term would corrupt the model rather than the
 *     money;
 *   - `crm360`'s `totalPurposeHits`, which counts chips and is not money at all.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

describe('why per-entry rounding is the rule', () => {
  it('twenty small errors add up when you round only at the end', () => {
    const noisy = Array.from({ length: 20 }, () => 0.004);
    expect(round2(noisy.reduce((a, b) => a + b, 0))).toBe(0.08); // sum then round
    expect(sumMoney(noisy)).toBe(0);                             // round each, then sum
  });

  it('the classic float sum', () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(sumMoney([0.1, 0.2])).toBe(0.3);
  });

  it('a missing or unreadable value is 0, never NaN spreading through the total', () => {
    expect(sumMoney([100, undefined, null, 'x', NaN, 50])).toBe(150);
  });

  it('negatives still subtract — a reversal is money too', () => {
    // Each is rounded first: 100.005 → 100.01, -50.004 → -50.00. So 50.01, not 50 — which is the
    // point of per-entry rounding, and which I got wrong when I first wrote this expectation.
    expect(round2(100.005)).toBe(100.01);
    expect(round2(-50.004)).toBe(-50);
    expect(sumMoney([100.005, -50.004])).toBe(50.01);
  });

  it('an empty list is 0, not NaN', () => {
    expect(sumMoney([])).toBe(0);
  });
});

describe('the eight totals that had no rounding at all', () => {
  /**
   * Five of the eight moved behind `deals/deal-kind.ts` when rentals arrived (A2, 2026-10-08): a
   * sales total now has to exclude leases, so it goes through `splitValues` / `splitContractValues`
   * instead of summing prices inline. The guarantee this suite exists for is unchanged, because
   * those two functions round per entry with `sumMoney` — asserted directly below.
   */
  const sites: [string[], string][] = [
    // The agency page's total moved into agency-master.rules (2026-12-10), shared with the Master Agency list.
    [['agency', 'agency-master.rules.ts'], 'const { salesValue, rentalValue, rentalDeals } = splitValues(deals);'],
    [['crm360', 'crm360.service.ts'], 'const openSplit = splitValues(openDealRows);'],
    [['crm360', 'crm360.service.ts'], 'const reservationValue = sumMoney('],
    [['crm360', 'crm360.service.ts'], 'const hrValue = sumMoney('],
    [['deals', 'deals.service.ts'], 'splitContractValues(list)'],
    [['deals', 'deals.service.ts'], 'splitValues(kept)'],
    [['deals', 'deals.service.ts'], 'splitContractValues(won)'],
    [['deposits', 'deposits.service.ts'], 'const totalDeposited = sumMoney('],
  ];

  for (const [parts, needle] of sites) {
    it(`${parts[0]}: ${needle.slice(0, 34)}…`, () => {
      expect(SRC(...parts)).toContain(needle);
    });
  }

  it('the splitter the five moved into still rounds per entry', () => {
    // Without this, routing a total through deal-kind.ts would quietly drop the per-entry rounding
    // these eight sites were fixed for, and every test above would still be green.
    const src = SRC('deals', 'deal-kind.ts');
    expect(src).toContain('salesValue: sumMoney(');
    expect(src).toContain('rentalValue: sumMoney(');
    expect(src).not.toMatch(/reduce\(\(\w+, \w+\) => \w+ \+/);
  });

  it('none of them is left adding raw floats', () => {
    for (const f of [['agency', 'agency.service.ts'], ['crm360', 'crm360.service.ts'],
      ['deals', 'deals.service.ts'], ['deposits', 'deposits.service.ts']]) {
      const src = SRC(...f);
      expect(src).not.toContain('reduce((n, d) => n + ((d.sellingPrice ?? 0) - (d.discount ?? 0)), 0)');
      expect(src).not.toContain('reduce((n, b) => n + value(b), 0)');
      expect(src).not.toContain('reduce((sum, d) => sum + Number(d.depositAmount), 0)');
    }
  });

  it('the deposits total is a number, not the array an unfinished edit left behind', () => {
    // My first pass replaced the reduce with a bare `.map(...)` and the variable became an array.
    // tsc did not complain because it was only ever put into a response object.
    const src = SRC('deposits', 'deposits.service.ts');
    expect(src).toContain('const totalDeposited = sumMoney(');
    expect(src).not.toMatch(/const totalDeposited = deposits\s*\n\s*\.filter/);
  });
});

describe('what was deliberately NOT changed', () => {
  it('sums whose items are already rounded one by one', () => {
    // `round2(l.amount ?? 0)` per item makes `round2(total)` equivalent to sumMoney.
    const src = SRC('commission', 'commission.rules.ts');
    expect(src).toContain('const amount = round2(l.amount ?? 0);');
  });

  it('the forecast regression, which is not money', () => {
    const src = SRC('ai-forecast', 'ai-forecast.controller.ts');
    expect(src).toContain('const sumY = values.reduce((a, b) => a + b, 0);');
  });

  it('a count of purpose chips, which is not money either', () => {
    expect(SRC('crm360', 'crm360.service.ts')).toContain('const totalPurposeHits =');
  });
});
