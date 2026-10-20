import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { round2, sumMoney } from '../../src/common/money';
import { round2 as fromCommission } from '../../src/commission/commission.rules';
import { round2 as fromPayments } from '../../src/payments/payment.rules';

/**
 * One rounder for money, because three of them disagreed (2026-10-06).
 *
 *   commission/commission.rules   Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100
 *   payments/payment.rules        Math.round((n + Number.EPSILON) * 100) / 100
 *   commission/agency-rate.rules  Math.round(n * 100) / 100
 *
 * The third had no EPSILON, and that is not cosmetic: `1.005 * 100` is 100.49999999999999 in binary
 * floating point, so plain `Math.round` gave **1.00** where the other two gave **1.01**. A
 * commission computed through the agency-rate path and the same commission through the commission
 * path could differ by a satang, on the same screen.
 *
 * They also disagreed about nothing: `round2(undefined)` was NaN in two of them and 0 in the third.
 *
 * The disagreement is asserted here with the old formulas written out, so the claim is checked
 * rather than described — and so nobody "simplifies" the EPSILON away again.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

/** The three implementations as they were. */
const oldAgencyRate = (n: number) => Math.round(n * 100) / 100;
const oldCommission = (n: unknown) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const oldPayments = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

describe('the disagreement that motivated this', () => {
  it('1.005 rounded two different ways', () => {
    expect(oldAgencyRate(1.005)).toBe(1);
    expect(oldCommission(1.005)).toBe(1.01);
    expect(oldAgencyRate(1.005)).not.toBe(oldCommission(1.005));
  });

  it('1.015 too', () => {
    expect(oldAgencyRate(1.015)).toBe(1.01);
    expect(oldPayments(1.015)).toBe(1.02);
  });

  it('and about a missing value: NaN in two, 0 in one', () => {
    expect(Number.isNaN(oldAgencyRate(undefined as never))).toBe(true);
    expect(Number.isNaN(oldPayments(undefined as never))).toBe(true);
    expect(oldCommission(undefined)).toBe(0);
  });

  it('the shared one settles it the safe way', () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2(1.015)).toBe(1.02);
    expect(round2(undefined)).toBe(0);
  });
});

describe('rounding money', () => {
  it('leaves exact values alone', () => {
    expect(round2(0)).toBe(0);
    expect(round2(100)).toBe(100);
    expect(round2(1234.56)).toBe(1234.56);
  });

  it('rounds half up, which is what a person reading an invoice expects', () => {
    expect(round2(2.345)).toBe(2.35);
    expect(round2(0.005)).toBe(0.01);
  });

  it('never returns NaN, whatever it is handed', () => {
    // NaN in a money column propagates through every sum it touches, and renders as "NaN".
    for (const bad of [undefined, null, '', 'abc', NaN, Infinity, -Infinity, {}, []]) {
      expect(round2(bad)).not.toBeNaN();
      expect(Number.isFinite(round2(bad))).toBe(true);
    }
  });

  it('reads a numeric string, because Prisma Decimal columns arrive as strings', () => {
    expect(round2('1234.56')).toBe(1234.56);
    expect(round2('0.005')).toBe(0.01);
  });

  it('keeps the sign of a negative, for a refund or an adjustment', () => {
    expect(round2(-2.345)).toBe(-2.34);   // Math.round rounds -2.345 toward +Infinity
    expect(round2(-100)).toBe(-100);
  });
});

describe('summing money', () => {
  it('rounds each entry before adding, not the total', () => {
    // Twenty entries each 0.004 out: rounding the total hides the drift, rounding each shows the
    // real figure. The commission rules already said "per entry, then summed".
    expect(sumMoney([0.004, 0.004, 0.004])).toBe(0);
    expect(sumMoney([0.005, 0.005, 0.005])).toBe(0.03);
  });

  it('handles an empty list', () => {
    expect(sumMoney([])).toBe(0);
  });

  it('treats an unusable entry as zero rather than poisoning the total', () => {
    expect(sumMoney([100, undefined, 'abc', 50])).toBe(150);
  });

  it('sums a realistic commission list exactly', () => {
    expect(sumMoney([1234.56, 789.01, 0.43])).toBe(2024);
  });
});

describe('all three modules now share it', () => {
  it('commission.rules and payment.rules re-export the same function', () => {
    expect(fromCommission).toBe(round2);
    expect(fromPayments).toBe(round2);
  });

  it('no module keeps its own body', () => {
    for (const parts of [['commission', 'commission.rules.ts'], ['payments', 'payment.rules.ts'],
      ['commission', 'agency-rate.rules.ts']]) {
      const src = SRC(...parts);
      expect(src).toContain("from '../common/money'");
      expect(src).not.toContain('export function round2(n: number): number {');
    }
  });

  it('the EPSILON-less version is gone', () => {
    expect(SRC('commission', 'agency-rate.rules.ts')).not.toContain('const round2 = (n: number) => Math.round(n * 100) / 100;');
  });
});
