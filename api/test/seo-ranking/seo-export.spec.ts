import ExcelJS from 'exceljs';
import { HEADER_ROWS, toXlsx } from '../../src/seo-ranking/seo-ranking.excel';
import { SOURCE_URL, compareKeyword, fileBase, toSheet, windowsEnding, type GscRow } from '../../src/seo-ranking/seo-ranking.rules';

/**
 * The PDF and the Excel file in the owner's template's layout (owner, 2026-12-31: "PDF and Excel
 * download in the same layout as the template"). Both are drawn from one sheet, so they cannot
 * drift apart; the PDF's drawing of it is checked in test/web/seo-ranking-page.spec.ts.
 */
const at = (page: string, position: number, impressions = 1, clicks = 0): GscRow => ({ page, position, impressions, clicks });
const A = 'https://globaltopgroup.com/properties/the-cloud/';
const B = 'https://globaltopgroup.com/blog/condos-for-rent-pattaya-guide/';
const w = windowsEnding('2026-12-27');
const results = [
  compareKeyword(1, 'investment property thailand', [], [at(A, 4.1, 16), at(B, 10.5, 4)]),
  compareKeyword(2, 'condo sale pattaya', [at(A, 2.3)], [at(A, 3, 1)]),
  compareKeyword(3, 'the best central pattaya', [], []),
  compareKeyword(4, 'condo for rent in pattaya', [at(A, 6), at(B, 3)], [at(A, 6.5, 2)]),
  compareKeyword(39, 'ที่พัก พัทยา', [], []),
];
const sheet = toSheet(results, w);

describe('the sheet: the template\'s columns', () => {
  it('has the template\'s two header rows, left to right', () => {
    expect(sheet.groups.map((g) => [g.label, g.span])).toEqual([
      ['', 1], ['Globaltopgroup.com', 1], ['Initial Ranking', 1], ['Current Ranking', 5], ['Ranking Comparison', 1], ['Target Page', 1], ['Note:', 1],
    ]);
    expect(sheet.columns.map((c) => c.label)).toEqual([
      'Number', 'Keywords',
      '(14/12/2026 to 20/12/2026), Last Time Report Position (Last 07 Days Data)',
      '(21/12/2026 to 27/12/2026), Current Position, 07 Days',
      'Diff', 'Impression', 'Clicks', 'CTR', 'Page', 'URLs', SOURCE_URL,
    ]);
    expect(sheet.groups.reduce((n, g) => n + g.span, 0)).toBe(sheet.columns.length);
    // the template's header colours: Initial Ranking green, the current position and Diff amber
    expect(sheet.columns.filter((c) => c.tone).map((c) => [c.key, c.tone])).toEqual([['initial', 'green'], ['current', 'amber'], ['diff', 'amber']]);
  });

  it('one block per keyword, one row per URL, each row the nine cells after Number and Keyword', () => {
    expect(sheet.blocks.map((b) => [b.number, b.keyword, b.rows.length])).toEqual([
      [1, 'investment property thailand', 2], [2, 'condo sale pattaya', 1], [3, 'the best central pattaya', 1],
      [4, 'condo for rent in pattaya', 2], [39, 'ที่พัก พัทยา', 1],
    ]);
    for (const b of sheet.blocks) for (const r of b.rows) expect(r).toHaveLength(sheet.columns.length - 2);
    expect(sheet.blocks[3].rows.map((r) => r.map((c) => c.text))).toEqual([
      ['6', '6.5', '0.5', '2', '0', '0%', 'On 1st Page', A, ''],
      ['3', 'Not in Google this week', '—', '0', '0', '0%', 'Disappeared', B, ''],
    ]);
  });

  it('is titled with the keyword count, the site and the weeks', () => {
    expect(sheet.title).toBe('Keywords Ranking 005: globaltopgroup.com, Google Search');
    expect(sheet.subtitle).toBe('21/12/2026 to 27/12/2026 compared with 14/12/2026 to 20/12/2026. Data from Google Search Console.');
    expect(fileBase(72, w)).toBe('Keywords_Ranking_072_globaltopgroup.com_21-12-2026_to_27-12-2026');
  });
});

describe('the Excel file', () => {
  let ws: ExcelJS.Worksheet;
  beforeAll(async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await toXlsx(sheet)) as unknown as ExcelJS.Buffer);
    ws = wb.getWorksheet('Keywords Ranking')!;
  });
  const text = (r: number, c: number) => {
    const v = ws.getCell(r, c).value as unknown;
    return v && typeof v === 'object' && 'text' in (v as object) ? String((v as { text: unknown }).text) : String(v ?? '');
  };

  it('has the template\'s header rows under the title', () => {
    expect(text(1, 1)).toBe(sheet.title);
    expect(text(2, 1)).toBe(sheet.subtitle);
    expect([1, 2, 3, 4, 9, 10, 11].map((c) => text(3, c))).toEqual(['', 'Globaltopgroup.com', 'Initial Ranking', 'Current Ranking', 'Ranking Comparison', 'Target Page', 'Note:']);
    expect(Array.from({ length: 11 }, (_, i) => text(HEADER_ROWS, i + 1))).toEqual(sheet.columns.map((c) => c.label));
    expect((ws.getCell(HEADER_ROWS, 3).fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FF548235');
    expect((ws.getCell(HEADER_ROWS, 5).fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFFFC000');
  });

  it('"Current Ranking" spans its five columns; Number and Keyword span a keyword\'s URL rows', () => {
    const merges = (ws as unknown as { _merges: Record<string, { model: { top: number; left: number; bottom: number; right: number } }> })._merges;
    const ranges = Object.values(merges).map((m) => m.model);
    expect(ranges).toContainEqual({ top: 3, left: 4, bottom: 3, right: 8 });
    const first = HEADER_ROWS + 1; // keyword 1 has two URLs
    expect(ranges).toContainEqual({ top: first, left: 1, bottom: first + 1, right: 1 });
    expect(ranges).toContainEqual({ top: first, left: 2, bottom: first + 1, right: 2 });
    expect(ws.getCell(first, 1).value).toBe(1);
    expect(text(first, 2)).toBe('investment property thailand');
  });

  it('positions and counts are numbers, a URL is a link, and the colours are the template\'s', () => {
    const r = HEADER_ROWS + 1;
    expect(ws.getCell(r, 4).value).toBe(4.1);
    expect(ws.getCell(r, 6).value).toBe(16);
    expect(ws.getCell(r, 10).value).toEqual({ text: A, hyperlink: A });
    expect(text(r, 5)).toBe('New');
    expect((ws.getCell(r, 5).fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFFFFF00');
    const down = HEADER_ROWS + 3; // condo sale pattaya: 2.3 -> 3
    expect(ws.getCell(down, 5).value).toBe(0.7);
    expect((ws.getCell(down, 9).fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFF8CBAD');
    const gone = HEADER_ROWS + 6; // condo for rent in pattaya, its second URL
    expect(text(gone, 9)).toBe('Disappeared');
    expect((ws.getCell(gone, 9).fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFFF0000');
  });

  it('a keyword with no data reads "Not in Google", and no cell holds an error value', () => {
    const r = HEADER_ROWS + 4; // the best central pattaya
    expect([3, 4, 5, 9].map((c) => text(r, c))).toEqual(['Not in Google', 'Not in Google this week', '—', 'Unchanged']);
    const all: string[] = [];
    ws.eachRow((row) => row.eachCell((c) => { all.push(String(c.text)); }));
    expect(all.join('|')).not.toMatch(/#VALUE!|N\/A|NaN|Infinity|undefined|\bnull\b/);
    expect(all).toContain('ที่พัก พัทยา');
  });
});
