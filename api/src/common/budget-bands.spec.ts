import { BUDGET_BANDS, bandOfMillions, conversionBand, isBudgetBand, parseBudget } from './budget-bands';

// Budget ranges (owner, 2026-09-29). The conversion cases below are the real values found on live
// customers when the change was made, so the rules are tested against what people actually typed.

describe('the ranges', () => {
  it('are the owner’s five, with an open range at each end', () => {
    expect(BUDGET_BANDS).toEqual(['Under 2 MB', '2–5 MB', '5–8 MB', '8–13 MB', '13–18 MB', '18–22 MB', '22 MB +']);
  });

  it('an amount inside a range lands in it', () => {
    expect(bandOfMillions(1.5)).toBe('Under 2 MB');
    expect(bandOfMillions(3.7)).toBe('2–5 MB');
    expect(bandOfMillions(6.5)).toBe('5–8 MB');
    expect(bandOfMillions(11.5)).toBe('8–13 MB');
    expect(bandOfMillions(15)).toBe('13–18 MB');
    expect(bandOfMillions(20)).toBe('18–22 MB');
    expect(bandOfMillions(30)).toBe('22 MB +');
  });

  it('an amount exactly on an edge goes to the higher range', () => {
    expect(bandOfMillions(2)).toBe('2–5 MB');
    expect(bandOfMillions(5)).toBe('5–8 MB');
    expect(bandOfMillions(8)).toBe('8–13 MB');
    expect(bandOfMillions(13)).toBe('13–18 MB');
    expect(bandOfMillions(18)).toBe('18–22 MB');
    expect(bandOfMillions(22)).toBe('22 MB +');
  });

  it('knows its own values and nothing else', () => {
    expect(isBudgetBand('5–8 MB')).toBe(true);
    expect(isBudgetBand('5-8 MB')).toBe(false); // hyphen, not the en dash the list uses
    expect(isBudgetBand(null)).toBe(false);
  });
});

describe('converting what people typed', () => {
  const band = (s: string) => parseBudget(s).band;

  it('a full baht figure', () => {
    expect(band('2000000')).toBe('2–5 MB');
    expect(band('4800000')).toBe('2–5 MB');
    expect(band('4,370,000')).toBe('2–5 MB');
    expect(band('8000000')).toBe('8–13 MB');
    expect(band('10000000')).toBe('8–13 MB');
  });

  it('millions, however it was written', () => {
    expect(band('5 MB')).toBe('5–8 MB');
    expect(band('3 MB')).toBe('2–5 MB');
    expect(band('10 MB')).toBe('8–13 MB');
    expect(band('15 MB')).toBe('13–18 MB');
    expect(band('3M THB')).toBe('2–5 MB');
    expect(band('2.5M THB')).toBe('2–5 MB');
    expect(band('3.7M THB')).toBe('2–5 MB');
    expect(band('THB 15M')).toBe('13–18 MB');
    expect(band('THB 11.5M')).toBe('8–13 MB');
    expect(band('3.5 M.')).toBe('2–5 MB');
    expect(band('30 million')).toBe('22 MB +');
    expect(band('5 ล้านบาท')).toBe('5–8 MB');
  });

  it('a range that sits inside one of ours', () => {
    expect(band('6-7 MB')).toBe('5–8 MB');
    expect(band('5-7MB')).toBe('5–8 MB');
    expect(band('3-4 MB')).toBe('2–5 MB');
  });

  it('a value that is already a range is kept', () => {
    expect(band('13–18 MB')).toBe('13–18 MB');
  });
});

describe('left as typed, for a person to decide', () => {
  const why = (s: string) => { const r = parseBudget(s); expect(r.band).toBeNull(); return r.why; };

  it('another currency', () => {
    expect(why('$300-500K')).toBe('not in baht');
    expect(why('USD 400000')).toBe('not in baht');
  });

  it('a small number with no unit — "5000" might be missing zeros, "5" might mean 5 million', () => {
    expect(why('5000')).toBe('no unit, too small to be baht');
    expect(why('5')).toBe('no unit, too small to be baht');
  });

  it('something that is not an amount at all', () => {
    expect(why('F323')).toBe('not only an amount');
    expect(why('up to 8M')).toBe('not only an amount');
    expect(why('ask later')).toBe('no amount');
  });

  it('a range that crosses two of ours', () => {
    expect(why('4-6 MB')).toBe('spans two ranges');
  });

  it('nothing typed', () => {
    expect(why('   ')).toBe('empty');
    expect(why(null as unknown as string)).toBe('empty');
  });
});

// Every distinct budget typed on a live customer on 2026-09-29, with how many customers typed it and
// the range the one-time conversion gives it (null = stays as typed). 45 customers in all.
const LIVE: [typed: string, customers: number, becomes: string | null][] = [
  ['$300-500K', 1, null], ['5000', 1, null], ['F323', 1, null],
  ['2.6', 1, '2–5 MB'], ['3.5', 1, '2–5 MB'], ['4', 1, '2–5 MB'], ['3 450 000', 1, '2–5 MB'], ['3M up', 1, '2–5 MB'],
  ['2000000', 3, '2–5 MB'], ['2400000', 1, '2–5 MB'], ['3000000', 1, '2–5 MB'], ['4000000', 1, '2–5 MB'],
  ['4100000', 1, '2–5 MB'], ['4370000', 1, '2–5 MB'], ['4800000', 2, '2–5 MB'],
  ['2-3 million', 1, '2–5 MB'], ['2.5-2.7M THB', 1, '2–5 MB'], ['2.5M THB', 1, '2–5 MB'], ['THB 2.3-2.5 MB', 1, '2–5 MB'],
  ['3 mb', 1, '2–5 MB'], ['3 MB', 1, '2–5 MB'], ['3MB', 1, '2–5 MB'], ['3M THB', 1, '2–5 MB'], ['3-4 MB', 1, '2–5 MB'],
  ['3.5 M.', 1, '2–5 MB'], ['3.7M THB', 1, '2–5 MB'], ['4 M', 1, '2–5 MB'], ['4.95 M', 1, '2–5 MB'],
  ['5 MB', 2, '5–8 MB'], ['5-7MB', 1, '5–8 MB'], ['6-7 MB', 1, '5–8 MB'], ['7,000,000', 1, '5–8 MB'],
  ['8000000', 2, '8–13 MB'], ['10 MB', 1, '8–13 MB'], ['10000000', 1, '8–13 MB'], ['THB 11.5M', 1, '8–13 MB'],
  ['15 MB', 1, '13–18 MB'], ['15MB', 1, '13–18 MB'], ['THB 15M', 1, '13–18 MB'],
  ['30 million', 1, '22 MB +'],
];

describe('the one-time conversion of the live budgets', () => {
  it.each(LIVE)('"%s" (%i customer/s) → %s', (typed, _n, becomes) => {
    expect(conversionBand(typed)).toBe(becomes);
  });

  it('covers all 45 customers: 42 get a range, 3 stay as typed', () => {
    const total = LIVE.reduce((n, [, c]) => n + c, 0);
    const converted = LIVE.filter(([, , b]) => b).reduce((n, [, c]) => n + c, 0);
    expect(total).toBe(45);
    expect(converted).toBe(42);
  });

  it('a value already a range is left as it is, and blanks give nothing', () => {
    expect(conversionBand('8–13 MB')).toBe('8–13 MB');
    expect(conversionBand('  ')).toBeNull();
    expect(conversionBand(null)).toBeNull();
  });

  it('reviewed decisions match the typed text exactly (after trimming), nothing looser', () => {
    expect(conversionBand(' 3M up ')).toBe('2–5 MB');
    expect(conversionBand('3m UP')).toBeNull(); // not what was reviewed — stays as typed
  });
});
