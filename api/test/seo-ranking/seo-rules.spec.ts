import {
  BEYOND, DASH, DISAPPEARED, KEYWORDS_FROM_FILE, LAG_DAYS, NEW, NOT_IN_GOOGLE, NOT_IN_GOOGLE_THIS_WEEK, UNCHANGED,
  bangkokToday, cleanKeyword, compareKeyword, ctrOf, isReportableWeekEnd, normalizeKeyword, pageLabel, pageNumber,
  rowCells, summarize, toSheet, windowsEnding, windowsFor, type GscRow,
} from '../../src/seo-ranking/seo-ranking.rules';

/**
 * SEO keyword ranking report (owner, 2026-12-31). The rules are read off the owner's hand-made sheet,
 * "Keywords Ranking 072 ... 015-010-2026 TO 021 OCTOBER 2026 GlobalTopGroup GoogleSearch"; the numbers
 * in these tests are its own rows.
 */
const at = (page: string, position: number, impressions = 1, clicks = 0): GscRow => ({ page, position, impressions, clicks });
const A = 'https://globaltopgroup.com/properties/the-cloud/';
const B = 'https://globaltopgroup.com/properties/city-garden-pattaya/';
const C = 'https://globaltopgroup.com/blog/know-before-travel-pattaya/';

describe('the comparison of one URL over two weeks', () => {
  it('Diff is current minus previous: moving down is positive (template: 2.3 -> 3 is 0.7)', () => {
    const [r] = compareKeyword(2, 'condo sale pattaya', [at(A, 2.3)], [at(A, 3)]).rows;
    expect(r).toMatchObject({ initial: 2.3, current: 3, diff: 0.7, move: 'down', page: 'On 1st Page' });
  });

  it('moving up is negative (template: 14 -> 2.9 is -11.1)', () => {
    const [r] = compareKeyword(37, 'condo pattaya', [at(A, 14)], [at(A, 2.9)]).rows;
    expect(r).toMatchObject({ diff: -11.1, move: 'up', page: 'On 1st Page' });
  });

  it('keeps one decimal without float noise (10.5 -> 10.3 is -0.2, not -0.1999...)', () => {
    const [r] = compareKeyword(37, 'condo pattaya', [at(A, 10.5)], [at(A, 10.3)]).rows;
    expect(r.diff).toBe(-0.2);
    expect(compareKeyword(1, 'x', [at(A, 1.04)], [at(A, 1.06)]).rows[0]).toMatchObject({ initial: 1, current: 1.1, diff: 0.1 });
  });

  it('the same position is "same", and still names its page', () => {
    const [r] = compareKeyword(37, 'condo pattaya', [at(A, 1)], [at(A, 1)]).rows;
    expect(r).toMatchObject({ diff: 0, move: 'same', page: 'On 1st Page' });
  });

  it('a URL only in the previous week Disappeared; its position this week says so in words', () => {
    const [r] = compareKeyword(4, 'condo for rent in pattaya', [at(A, 3)], []).rows;
    expect(r).toMatchObject({ initial: 3, current: null, diff: null, move: 'gone', page: DISAPPEARED, impressions: 0, clicks: 0, ctr: 0 });
    const cells = rowCells(r);
    expect(cells[1].text).toBe(NOT_IN_GOOGLE_THIS_WEEK);
    expect(cells[2].text).toBe(DASH);
    expect(cells[6]).toEqual({ text: 'Disappeared', tone: 'red' });
  });

  it('a URL only in this week is New (template: blank -> 44 is "On 5th Page")', () => {
    const [r] = compareKeyword(19, 'is pattaya worth visiting', [], [at(C, 44, 2)]).rows;
    expect(r).toMatchObject({ initial: null, current: 44, diff: null, move: 'new', page: 'On 5th Page' });
    const cells = rowCells(r);
    expect(cells[0].text).toBe(NOT_IN_GOOGLE);
    expect(cells[2]).toEqual({ text: NEW, tone: 'yellow' });
    expect(cells[6]).toEqual({ text: 'On 5th Page', tone: 'yellow' });
  });

  it('yellow marks a change: the Diff cell for up, down and new; the page cell yellow up, orange down', () => {
    const k = compareKeyword(1, 'k', [at(A, 14), at(B, 22), at(C, 1)], [at(A, 2.9), at(B, 28), at(C, 1)]);
    const byUrl = Object.fromEntries(k.rows.map((r) => [r.url, rowCells(r)]));
    expect(byUrl[A][2].tone).toBe('yellow');
    expect(byUrl[A][6].tone).toBe('yellow');
    expect(byUrl[B][2].tone).toBe('yellow');
    expect(byUrl[B][6]).toEqual({ text: 'On 3rd Page', tone: 'orange' });
    expect(byUrl[C][2].tone).toBeUndefined();
    expect(byUrl[C][6].tone).toBeUndefined();
  });

  it('one row per URL, best position first, URLs of either week', () => {
    const k = compareKeyword(68, 'คอนโดพัทยา', [at(A, 2.3), at(B, 14), at(C, 2)], [at(B, 45), at(A, 20)]);
    expect(k.rows.map((r) => [r.url, r.move])).toEqual([[A, 'down'], [B, 'down'], [C, 'gone']]);
  });
});

describe('the page of a position, as the template counts it', () => {
  it.each([
    [1, 'On 1st Page'], [4.1, 'On 1st Page'], [10.3, 'On 1st Page'], [10.5, 'On 1st Page'], [10.9, 'On 1st Page'],
    [11, 'On 2nd Page'], [11.3, 'On 2nd Page'], [17, 'On 2nd Page'], [20, 'On 2nd Page'],
    [25.8, 'On 3rd Page'], [30, 'On 3rd Page'], [34, 'On 4th Page'], [36.2, 'On 4th Page'],
    [44, 'On 5th Page'], [50, 'On 5th Page'], [50.4, 'On 5th Page'], [51, BEYOND], [87.6, BEYOND],
  ])('%p is %p', (pos, label) => {
    expect(pageLabel(pos as number)).toBe(label);
  });

  it('never below page 1', () => {
    expect(pageNumber(0.6)).toBe(1);
  });
});

describe('CTR', () => {
  it('is clicks over impressions as a percentage, one decimal', () => {
    expect(ctrOf(2, 88)).toBe(2.3);
    expect(ctrOf(1, 3)).toBe(33.3);
    expect(ctrOf(3, 3)).toBe(100);
  });
  it('is 0 with no impressions, never NaN or Infinity', () => {
    expect(ctrOf(0, 0)).toBe(0);
    expect(ctrOf(5, 0)).toBe(0);
    const [r] = compareKeyword(1, 'k', [], [at(A, 3, 10, 1)]).rows;
    expect(rowCells(r)[5].text).toBe('10%');
  });
});

describe('a keyword Google did not show (the negative case)', () => {
  const k = compareKeyword(5, 'pattaya travel', [], []);

  it('still has one row, which says "Not in Google" in words', () => {
    expect(k.rows).toHaveLength(1);
    expect(k.rows[0]).toMatchObject({ url: null, initial: null, current: null, diff: null, move: 'none', page: UNCHANGED, impressions: 0, clicks: 0, ctr: 0 });
    expect(rowCells(k.rows[0]).map((c) => c.text)).toEqual([NOT_IN_GOOGLE, NOT_IN_GOOGLE_THIS_WEEK, DASH, '0', '0', '0%', UNCHANGED, '', '']);
  });

  it('never shows an error value anywhere in the sheet', () => {
    const w = windowsFor('2026-12-31');
    const results = [
      k,
      compareKeyword(6, 'gone', [at(A, 3)], []),
      compareKeyword(7, 'new', [], [at(A, 44)]),
      compareKeyword(8, 'odd figures', [{ page: A, position: NaN, impressions: NaN, clicks: Infinity }], [{ page: B, position: 0, impressions: -2, clicks: 0 }]),
    ];
    const text = JSON.stringify(toSheet(results, w));
    expect(text).not.toMatch(/#VALUE!|N\/A|NaN|Infinity|undefined|null/);
    // rows with no usable position are not rankings: that keyword reads as not in Google
    expect(results[3].rows).toEqual([expect.objectContaining({ move: 'none', page: UNCHANGED })]);
  });

  it('is counted as not in Google', () => {
    expect(summarize([k, compareKeyword(6, 'k', [], [at(A, 4)])])).toMatchObject({ keywords: 2, notInGoogle: 1, new: 1, onPage1: 1 });
  });
});

describe('the two weeks, kept clear of Search Console\'s delay', () => {
  it('ends the current week on the latest Sunday at least three days back (Thursday 31 Dec 2026)', () => {
    expect(LAG_DAYS).toBe(3);
    expect(windowsFor('2026-12-31')).toEqual({
      current: { from: '2026-12-21', to: '2026-12-27' },
      previous: { from: '2026-12-14', to: '2026-12-20' },
    });
  });

  it('a week becomes due on the Wednesday after it, not before', () => {
    expect(windowsFor('2026-12-29').current).toEqual({ from: '2026-12-14', to: '2026-12-20' }); // Tuesday: Sunday 27th is only 2 days back
    expect(windowsFor('2026-12-30').current).toEqual({ from: '2026-12-21', to: '2026-12-27' }); // Wednesday
    expect(windowsFor('2027-01-02').current).toEqual({ from: '2026-12-21', to: '2026-12-27' }); // Saturday, still the same week
  });

  it('never ends less than three days back, on any day of the week', () => {
    for (let d = 0; d < 21; d++) {
      const today = new Date(Date.UTC(2027, 0, 1 + d)).toISOString().slice(0, 10);
      const w = windowsFor(today);
      const gap = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${w.current.to}T00:00:00Z`)) / 86_400_000;
      expect(gap).toBeGreaterThanOrEqual(3);
      expect(gap).toBeLessThanOrEqual(9);
      expect(new Date(`${w.current.to}T00:00:00Z`).getUTCDay()).toBe(0);
      expect(new Date(`${w.current.from}T00:00:00Z`).getUTCDay()).toBe(1);
    }
  });

  it('crosses the new year', () => {
    expect(windowsFor('2027-01-06')).toEqual({
      current: { from: '2026-12-28', to: '2027-01-03' },
      previous: { from: '2026-12-21', to: '2026-12-27' },
    });
  });

  it('the day is Bangkok\'s: 23:30 UTC on the 29th is already the 30th', () => {
    expect(bangkokToday(Date.parse('2026-12-29T23:30:00Z'))).toBe('2026-12-30');
    expect(bangkokToday(Date.parse('2026-12-29T16:59:00Z'))).toBe('2026-12-29');
  });

  it('labels both weeks with their dates in the headers', () => {
    const cols = toSheet([], windowsEnding('2026-12-27')).columns;
    expect(cols[2].label).toBe('(14/12/2026 to 20/12/2026), Last Time Report Position (Last 07 Days Data)');
    expect(cols[3].label).toBe('(21/12/2026 to 27/12/2026), Current Position, 07 Days');
  });

  it('a week asked for by hand must have ended on a Sunday at least three days back', () => {
    expect(isReportableWeekEnd('2026-12-27', '2026-12-31')).toBe(true);
    expect(isReportableWeekEnd('2026-12-27', '2026-12-29')).toBe(false);
    expect(isReportableWeekEnd('2026-12-26', '2026-12-31')).toBe(false);
    expect(isReportableWeekEnd('27/12/2026', '2026-12-31')).toBe(false);
    expect(isReportableWeekEnd(undefined, '2026-12-31')).toBe(false);
  });
});

describe('the keyword list', () => {
  it('starts from the 72 of the owner\'s file, each once, as Google stores searches', () => {
    expect(KEYWORDS_FROM_FILE).toHaveLength(72);
    expect(new Set(KEYWORDS_FROM_FILE).size).toBe(72);
    for (const k of KEYWORDS_FROM_FILE) expect(normalizeKeyword(k)).toBe(k);
    expect(KEYWORDS_FROM_FILE[0]).toBe('investment property thailand');
    expect(KEYWORDS_FROM_FILE[14]).toBe('property management pattaya');
    expect(KEYWORDS_FROM_FILE[71]).toBe('คอนโดพัทยาใต้');
  });

  it('has the Thai keywords as written, not the PDF\'s broken text layer', () => {
    expect(KEYWORDS_FROM_FILE).toContain('ที่พัก พัทยา');
    expect(KEYWORDS_FROM_FILE).toContain('ซื้อคอนโดพัทยา');
    expect(KEYWORDS_FROM_FILE).toContain('เที่ยวพัทยา 1 วัน');
    expect(KEYWORDS_FROM_FILE.join(' ')).not.toMatch(/[\u0400-\u04FF]/); // the text layer put Cyrillic where the tone marks are
  });

  it('a new keyword is cleaned and checked', () => {
    expect(cleanKeyword('  Condo   Jomtien ', [])).toEqual({ value: 'condo jomtien', problem: null });
    expect(cleanKeyword('', []).problem).toBe('Type a keyword');
    expect(cleanKeyword(42, []).problem).toBe('Type a keyword');
    expect(cleanKeyword('Condo Pattaya', ['condo pattaya']).problem).toBe('That keyword is already in the list');
    expect(cleanKeyword('x'.repeat(121), []).problem).toMatch(/at most 120/);
  });
});
