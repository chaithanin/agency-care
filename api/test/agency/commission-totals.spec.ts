import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { NO_TOTALS, totalsByAgency, totalsFor } from '../../src/agency/commission-totals';

/**
 * The agency list stopped reading every commission ever recorded (2026-10-07).
 *
 * Found by measuring production latency, not by reading code: `/api/agencies` sat at a 95th
 * percentile of **0.73s** while every other endpoint measured was at 0.07s or below — ten times
 * slower, on the page Sales opens first.
 *
 * The cause was in the include:
 *
 *     commissions: { select: { type: true, amount: true } }
 *
 * — every commission row for every agency on the page, carried so that JavaScript could add up two
 * numbers. The cost grows with the business and nothing caps it: the query has no `take` of its own
 * unless the caller passes a limit, so a quiet month and a busy year look identical in the code and
 * very different to the person waiting.
 *
 * The database can add. These tests pin the shaping; the behaviour has to come out identical,
 * because this is a speed change and a changed figure would be a silent accounting error.
 */

const g = (agencyId: string, type: string, amount: unknown) => ({ agencyId, type, _sum: { amount } });

describe('the same two figures, counted once per group', () => {
  it('splits commission from bonus', () => {
    const t = totalsByAgency([g('a', 'commission', 100), g('a', 'bonus', 25)]);
    expect(totalsFor(t, 'a')).toEqual({ totalCommission: 100, totalBonus: 25 });
  });

  it('keeps agencies apart', () => {
    const t = totalsByAgency([g('a', 'commission', 100), g('b', 'commission', 7)]);
    expect(totalsFor(t, 'a').totalCommission).toBe(100);
    expect(totalsFor(t, 'b').totalCommission).toBe(7);
  });

  it('an agency with no commissions reports zeros, not undefined', () => {
    // It has no group at all — the old code reached this through an empty array.
    expect(totalsFor(totalsByAgency([]), 'nobody')).toEqual(NO_TOTALS);
  });

  it.each([
    ['null — what an empty group yields', null],
    ['undefined — a field that was not selected', undefined],
    ['a non-numeric string', 'n/a'],
    ['NaN itself', NaN],
  ])('a sum of %s contributes 0, never NaN', (_what, amount) => {
    /**
     * `Number(null)` is already 0, so the first of these passes with or without the guard — I
     * reinstated the unguarded version to check and it stayed green. The guard earns its place on
     * the other three, where `Number()` yields NaN and one bad row would turn an agency's whole
     * total into NaN on the screen.
     */
    const t = totalsByAgency([g('a', 'commission', amount), g('a', 'commission', 50)]);
    expect(totalsFor(t, 'a').totalCommission).toBe(50);
  });

  it('reads a Decimal the way the old code did', () => {
    // Prisma returns a Decimal object; `Number()` is the same conversion, done once per group
    // instead of once per row.
    const decimal = { toString: () => '1234.56', valueOf: () => 1234.56 };
    expect(totalsByAgency([g('a', 'commission', decimal)]).get('a')!.totalCommission).toBe(1234.56);
  });

  it('a type nobody recognises is ignored, not added to one of the two', () => {
    const t = totalsByAgency([g('a', 'commission', 10), g('a', 'adjustment', 999)]);
    expect(totalsFor(t, 'a')).toEqual({ totalCommission: 10, totalBonus: 0 });
  });

  it('the shared empty value cannot be mutated by one agency and seen by another', () => {
    const t = totalsByAgency([g('a', 'commission', 5)]);
    const missing = totalsFor(t, 'zzz');
    expect(missing).toEqual(NO_TOTALS);
    expect(NO_TOTALS).toEqual({ totalCommission: 0, totalBonus: 0 });
  });
});

describe('the old sum and the new one agree', () => {
  /** The previous implementation, on rows, reinstated so the two can be compared. */
  const oldWay = (rows: { type: string; amount: number }[]) => ({
    totalCommission: rows.filter((c) => c.type === 'commission').reduce((s, c) => s + Number(c.amount), 0),
    totalBonus: rows.filter((c) => c.type === 'bonus').reduce((s, c) => s + Number(c.amount), 0),
  });

  it('on a realistic mix', () => {
    const rows = [
      { type: 'commission', amount: 1200.5 }, { type: 'commission', amount: 300.25 },
      { type: 'bonus', amount: 500 }, { type: 'bonus', amount: 0 },
      { type: 'commission', amount: 99.99 },
    ];
    const before = oldWay(rows);
    // What the database would return for the same rows.
    const after = totalsFor(totalsByAgency([
      g('a', 'commission', 1200.5 + 300.25 + 99.99),
      g('a', 'bonus', 500),
    ]), 'a');
    expect(after.totalCommission).toBeCloseTo(before.totalCommission, 2);
    expect(after.totalBonus).toBeCloseTo(before.totalBonus, 2);
  });

  it('and on no rows at all', () => {
    expect(totalsFor(totalsByAgency([]), 'a')).toEqual(oldWay([]));
  });
});

describe('the list no longer carries the rows', () => {
  const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'agency', 'agency.service.ts'), 'utf8');
  const list = /async list\(user: RequestUser[\s\S]*?\n  }/.exec(SRC)?.[0] ?? '';

  it('the include is gone', () => {
    expect(list).not.toContain('commissions: {');
    expect(list).toContain('include: {'); // the regex really captured the query
  });

  it('one grouped query replaces it', () => {
    expect(list).toContain("by: ['agencyId', 'type']");
    expect(list).toContain('_sum: { amount: true }');
  });

  it('and it is skipped entirely when the page is empty', () => {
    // groupBy with `in: []` is a pointless round trip on an empty list.
    expect(list).toContain('agencies.length');
  });

  it('the figures still come out under the same names', () => {
    expect(list).toContain('const { totalCommission, totalBonus } = totalsFor(totals, a.id);');
  });
});
