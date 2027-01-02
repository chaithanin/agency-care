import ExcelJS from 'exceljs';
import { readFileSync } from 'fs';
import { join } from 'path';
import { RequestMethod } from '@nestjs/common';
import { ROLES_KEY } from '../../src/auth/guards';
import { parseCreateIfMissing, parseRemoval } from '../../src/prisma/startup-skip';
import { NotConnectedError, type Connection, type SearchConsoleClient } from '../../src/seo-ranking/search-console.client';
import { SeoRankingController } from '../../src/seo-ranking/seo-ranking.controller';
import { toXlsx } from '../../src/seo-ranking/seo-ranking.excel';
import {
  IMPORT_MAX_BYTES, ReportFileError, pageWord, readSeoReport, sheetDay, spanFromText, spanProblem,
} from '../../src/seo-ranking/seo-ranking.import';
import { MemorySeoRankingStore } from '../../src/seo-ranking/seo-ranking.memory-store';
import {
  SEO_RANKING_MIGRATION_STATEMENTS, SEO_WEEK_STATUS_STATEMENTS, WEEK_STATUS_CHECK, applySeoRankingMigrations,
} from '../../src/seo-ranking/seo-ranking.migrations';
import { headOf, toDbDay } from '../../src/seo-ranking/seo-ranking.prisma-store';
import {
  IMPORTED_SOURCE, SITE, compareKeyword, summarize, toSheet, windowsEnding, type GscRow, type KeywordResult,
} from '../../src/seo-ranking/seo-ranking.rules';
import { SeoRankingService } from '../../src/seo-ranking/seo-ranking.service';
import { CONTENT_ROLES } from '../../src/marketing-content/marketing-content.rules';
import { hasFigures as webHasFigures } from '../../../web/src/pages/marketing/seo/seoRanking';

/**
 * "Import a report" (owner, 2027-01-02): the SEO team's own weekly Keywords Ranking sheet, read from
 * an .xlsx file, shown as a week of the report marked Imported. The sheet is built here in memory in
 * the layout of the owner's 072 report (15-21 Oct 2026 against 08-14 Oct 2026): merged Number and
 * Keywords cells over a keyword's URL rows, N/A and #VALUE!, blank filler rows, CTR shown as a
 * percentage, the oddly typed dates "015/10/2026" and "21/10/26". No file, database or Google here.
 */

const CLOUD = 'https://globaltopgroup.com/properties/the-cloud/';
const GUIDE = 'https://globaltopgroup.com/blog/condos-for-rent-pattaya-guide/';
const PARADISE = 'https://globaltopgroup.com/properties/paradise-ocean-view/';
const BUY = 'https://globaltopgroup.com/blog/buying-property-thailand/';
const LAND = 'https://globaltopgroup.com/blog/foreigners-buying-land-vs-condo-thailand-legal/';
const KNOW = 'https://globaltopgroup.com/blog/know-before-travel-pattaya/';
const CGP = 'https://globaltopgroup.com/properties/city-garden-pattaya/';
const LUX = 'https://globaltopgroup.com/blog/luxury-condo-rentals-pattaya/';

/** One URL row as the team types it: [initial, current, impressions, clicks, page, url, ctr?, note?]. */
type Cellish = string | number | null | ExcelJS.CellValue;
type SheetRow = [Cellish, Cellish, Cellish, Cellish, string, Cellish, Cellish?, string?];
interface SheetKeyword { number: number; keyword: string; rows: SheetRow[]; merged?: boolean }

const NA = 'N/A';
const filler: SheetRow = ['', '', '', '', 'Unchanged', ''];
const none: SheetRow = [NA, NA, '', '', 'Unchanged', ''];

const SHEET: SheetKeyword[] = [
  { number: 1, keyword: 'investment property thailand', rows: [['', 4.1, 16, 0, 'On 1st Page', CLOUD], ['', 10.5, 4, 0, 'On 1st Page', GUIDE]] },
  { number: 2, keyword: 'condo sale pattaya', rows: [[2.3, 3, 1, 0, 'On 1st Page', PARADISE], none] },
  { number: 3, keyword: 'the best central pattaya', rows: [none], merged: false },
  {
    number: 4, keyword: 'condo for rent in pattaya',
    rows: [[6, 6.5, 2, 0, 'On 1st Page', CLOUD, undefined, 'Title changed 12 Oct'], [3, NA, '', '', 'Disappeared', ''], filler, filler, filler],
  },
  {
    number: 8, keyword: 'can foreigners buy property in thailand',
    rows: [[35.4, 36.2, 17, 0, 'On 4th Page', { text: 's://globaltopgroup.com/blog/buying-property-thailand/', hyperlink: BUY }], [21.8, 25.8, 6, 0, 'on 3rd page', LAND]],
  },
  { number: 19, keyword: 'is pattaya worth visiting', rows: [['', 44, 2, 0, 'On 5th Page', KNOW], filler] },
  { number: 26, keyword: 'is pattaya dangerous', rows: [[8.5, NA, '', '', 'Disappeared', '']], merged: false },
  // a keyword typed once, its other rows left empty under it (not merged)
  { number: 33, keyword: 'the best condo pattaya', rows: [[1, 1, 1, 0, 'On 1st Page', CLOUD, '0%'], [13, 34, 1, 0, 'On 4th Page', GUIDE], ['', 35, 1, 0, 'On 4th Page', LUX]], merged: false },
  // CTR as the file shows it: a percentage (20%, though 1 of 10 is 10%), and a plain number the app works out instead
  { number: 30, keyword: 'central pattaya beach', rows: [[9, 8, 10, 1, 'On 1st Page', CLOUD, 'pct:0.2'], [12, 12, 10, 1, 'On 2nd Page', GUIDE, 0.1]] },
  { number: 65, keyword: 'อสังหาริมทรัพย์', rows: [[NA, NA, '', '', 'Disappeared', '']], merged: false },
  { number: 68, keyword: 'คอนโดพัทยา', rows: [[2.3, 20, 2, 0, 'On 2nd Page', CGP], [2, NA, '', '', 'Disappeared', ''], filler, filler] },
];

const COL = { number: 2, keyword: 3, initial: 4, current: 5, diff: 6, impressions: 7, clicks: 8, ctr: 9, page: 10, url: 11, note: 12 };
const HEAD_ROW = 4;

interface BuildOptions {
  previousHead?: string;
  currentHead?: string;
  site?: string;
  keywords?: SheetKeyword[];
  /** a heading left out */
  without?: keyof typeof COL;
}

/** The owner's 072 sheet, in memory: rows 1-2 empty, groups on row 3, headings on row 4, column A empty. */
async function build072(o: BuildOptions = {}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('Notes').getCell('A1').value = 'Weekly ranking, see the next sheet';
  const ws = wb.addWorksheet('Keywords Ranking 072');
  const g = (c: number, v: string) => { ws.getCell(HEAD_ROW - 1, c).value = v; };
  g(COL.keyword, o.site ?? 'Globaltopgroup.com');
  g(COL.initial, 'Initial Ranking');
  g(COL.current, 'Current Ranking');
  ws.mergeCells(HEAD_ROW - 1, COL.current, HEAD_ROW - 1, COL.ctr);
  g(COL.page, 'Ranking Comparison');
  g(COL.url, 'Target Page');
  g(COL.note, 'Note:');
  const heads: Record<keyof typeof COL, string> = {
    number: 'Number', keyword: 'Keywords ',
    initial: o.previousHead ?? '(08/10/2026 TO 14/10/26), Last Time Report Position (Last 07 Days Data)',
    current: o.currentHead ?? '(015/10/2026 TO 21/10/26), Current Position, 07 Days',
    diff: 'Diff', impressions: 'Impression', clicks: 'Clicks', ctr: 'CRT', page: 'Page', url: 'URLs', note: 'https://search.google.com/search-console/',
  };
  for (const [k, c] of Object.entries(COL) as Array<[keyof typeof COL, number]>) {
    if (k !== o.without) ws.getCell(HEAD_ROW, c).value = heads[k];
  }
  let r = HEAD_ROW + 1;
  for (const k of o.keywords ?? SHEET) {
    const first = r;
    for (const [initial, current, impressions, clicks, page, url, ctr, note] of k.rows) {
      // Number and Keywords on a keyword's first row: merged over its rows below, or those left empty
      if (r === first) {
        ws.getCell(r, COL.number).value = k.number;
        ws.getCell(r, COL.keyword).value = k.keyword;
      }
      ws.getCell(r, COL.initial).value = initial as ExcelJS.CellValue;
      ws.getCell(r, COL.current).value = current as ExcelJS.CellValue;
      // the sheet's own Diff: a formula, #VALUE! where a position is N/A
      const numeric = typeof initial === 'number' || initial === '' ? (typeof current === 'number' ? current - (typeof initial === 'number' ? initial : 0) : null) : null;
      ws.getCell(r, COL.diff).value = numeric == null
        ? { formula: `E${r}-D${r}`, result: { error: '#VALUE!' } } as ExcelJS.CellValue
        : { formula: `E${r}-D${r}`, result: Math.round(numeric * 10) / 10 } as ExcelJS.CellValue;
      ws.getCell(r, COL.impressions).value = impressions as ExcelJS.CellValue;
      ws.getCell(r, COL.clicks).value = clicks as ExcelJS.CellValue;
      const ctrCell = ws.getCell(r, COL.ctr);
      if (typeof ctr === 'string' && ctr.startsWith('pct:')) { ctrCell.value = { formula: `H${r}/G${r}`, result: Number(ctr.slice(4)) } as ExcelJS.CellValue; ctrCell.numFmt = '0%'; }
      else if (ctr !== undefined) ctrCell.value = ctr as ExcelJS.CellValue;
      else { ctrCell.value = { formula: `IFERROR(H${r}/G${r},0)`, result: 0 } as ExcelJS.CellValue; ctrCell.numFmt = '0%'; }
      ws.getCell(r, COL.page).value = page;
      ws.getCell(r, COL.url).value = url as ExcelJS.CellValue;
      if (note) ws.getCell(r, COL.note).value = note;
      r += 1;
    }
    if (k.merged !== false && r - 1 > first) {
      ws.mergeCells(first, COL.number, r - 1, COL.number);
      ws.mergeCells(first, COL.keyword, r - 1, COL.keyword);
    }
  }
  // the sheet's borders run on below the table: rows with a format and no value
  for (let e = r; e < r + 30; e++) ws.getCell(e, COL.keyword).border = { top: { style: 'thin' } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const kw = (list: KeywordResult[], keyword: string) => list.find((k) => k.keyword === keyword)!;

// ── reading the sheet ────────────────────────────────────────────────────────────────────────────

describe('reading the 072 sheet', () => {
  let report: Awaited<ReturnType<typeof readSeoReport>>;
  beforeAll(async () => { report = await readSeoReport(await build072()); });

  it('finds the headings under the title rows, on the sheet that has them, and the site they name', () => {
    expect(report.sheetName).toBe('Keywords Ranking 072');
    expect(report.site).toBe('globaltopgroup.com'); // not search.google.com, the Note heading
  });

  it('reads the two spans from the headings, as oddly as they are typed', () => {
    expect(report.previous).toEqual({ span: { from: '2026-10-08', to: '2026-10-14' }, text: '(08/10/2026 TO 14/10/26), Last Time Report Position (Last 07 Days Data)' });
    expect(report.current.span).toEqual({ from: '2026-10-15', to: '2026-10-21' });
    expect(report.windows).toEqual({ previous: { from: '2026-10-08', to: '2026-10-14' }, current: { from: '2026-10-15', to: '2026-10-21' } });
  });

  it('one keyword per merged block, in the file\'s order and numbers, Thai too', () => {
    expect(report.keywords.map((k) => [k.number, k.keyword, k.rows.length])).toEqual([
      [1, 'investment property thailand', 2],
      [2, 'condo sale pattaya', 1],
      [3, 'the best central pattaya', 1],
      [4, 'condo for rent in pattaya', 2],
      [8, 'can foreigners buy property in thailand', 2],
      [19, 'is pattaya worth visiting', 1],
      [26, 'is pattaya dangerous', 1],
      [33, 'the best condo pattaya', 3],
      [30, 'central pattaya beach', 2],
      [65, 'อสังหาริมทรัพย์', 1],
      [68, 'คอนโดพัทยา', 2],
    ]);
    expect(report.rowCount).toBe(18);
    // the empty filler rows inside the blocks, and the "N/A N/A Unchanged" row beside a real one
    expect(report.blankRows).toBe(7);
  });

  it('a URL new this week: the Diff is not the sheet\'s formula (which gives the position itself)', () => {
    expect(kw(report.keywords, 'investment property thailand').rows).toEqual([
      { url: CLOUD, initial: null, current: 4.1, diff: null, impressions: 16, clicks: 0, ctr: 0, move: 'new', page: 'On 1st Page' },
      { url: GUIDE, initial: null, current: 10.5, diff: null, impressions: 4, clicks: 0, ctr: 0, move: 'new', page: 'On 1st Page' },
    ]);
    expect(kw(report.keywords, 'is pattaya worth visiting').rows[0]).toMatchObject({ current: 44, diff: null, move: 'new', page: 'On 5th Page' });
  });

  it('both weeks: Diff = current - initial, up or down; the page words kept as written', () => {
    expect(kw(report.keywords, 'condo sale pattaya').rows).toEqual([
      { url: PARADISE, initial: 2.3, current: 3, diff: 0.7, impressions: 1, clicks: 0, ctr: 0, move: 'down', page: 'On 1st Page' },
    ]);
    expect(kw(report.keywords, 'can foreigners buy property in thailand').rows.map((r) => [r.initial, r.current, r.diff, r.move, r.page])).toEqual([
      [35.4, 36.2, 0.8, 'down', 'On 4th Page'], [21.8, 25.8, 4, 'down', 'On 3rd Page'],
    ]);
    expect(kw(report.keywords, 'the best condo pattaya').rows.map((r) => [r.initial, r.current, r.diff, r.move, r.url])).toEqual([
      [1, 1, 0, 'same', CLOUD], [13, 34, 21, 'down', GUIDE], [null, 35, null, 'new', LUX],
    ]);
  });

  it('N/A and #VALUE! are no value: a URL gone this week, a keyword Google showed in neither', () => {
    const rent = kw(report.keywords, 'condo for rent in pattaya').rows;
    expect(rent[0]).toEqual({ url: CLOUD, initial: 6, current: 6.5, diff: 0.5, impressions: 2, clicks: 0, ctr: 0, move: 'down', page: 'On 1st Page', note: 'Title changed 12 Oct' });
    expect(rent[1]).toEqual({ url: null, initial: 3, current: null, diff: null, impressions: 0, clicks: 0, ctr: 0, move: 'gone', page: 'Disappeared' });
    expect(kw(report.keywords, 'the best central pattaya').rows).toEqual([
      { url: null, initial: null, current: null, diff: null, impressions: 0, clicks: 0, ctr: 0, move: 'none', page: 'Unchanged' },
    ]);
    // "Disappeared" with N/A both weeks: the team's word decides
    expect(kw(report.keywords, 'อสังหาริมทรัพย์').rows[0]).toMatchObject({ initial: null, current: null, move: 'gone', page: 'Disappeared' });
    expect(kw(report.keywords, 'is pattaya dangerous').rows[0]).toMatchObject({ initial: 8.5, current: null, move: 'gone' });
  });

  it('a link cell gives its address, not the cut-off text it shows', () => {
    expect(kw(report.keywords, 'can foreigners buy property in thailand').rows[0].url).toBe(BUY);
  });

  it('CTR: a percentage as the file shows it; otherwise worked out from clicks and impressions', () => {
    expect(kw(report.keywords, 'central pattaya beach').rows.map((r) => [r.diff, r.move, r.ctr])).toEqual([[-1, 'up', 20], [0, 'same', 10]]);
  });

  it('the summary counts it like a fetched week', () => {
    expect(summarize(report.keywords)).toEqual({
      keywords: 11, onPage1: 5, up: 1, down: 6, new: 4, gone: 4, notInGoogle: 1, impressions: 73, clicks: 2,
    });
  });
});

describe('the parts of the reading', () => {
  it('days as the sheet types them', () => {
    expect(sheetDay('015', '10', '2026')).toBe('2026-10-15');
    expect(sheetDay('21', '10', '26')).toBe('2026-10-21');
    expect(sheetDay('21', '010', '2569')).toBe('2026-10-21'); // Buddhist era
    expect(sheetDay('31', '02', '2026')).toBeNull();
    expect(sheetDay('1', '1', '202')).toBeNull();
    expect(spanFromText('(015/10/2026 TO 21/10/26), Current Position, 07 Days')).toEqual({ from: '2026-10-15', to: '2026-10-21' });
    expect(spanFromText('(21/12/2026 to 27/12/2026), Current Position, 07 Days')).toEqual({ from: '2026-12-21', to: '2026-12-27' });
    expect(spanFromText('Current Position, 07 Days')).toBeNull();
    expect(spanFromText('(21/10/2026 TO 15/10/2026)')).toBeNull(); // backwards
  });

  it('the page words in the report\'s own spelling; others kept', () => {
    expect(pageWord('on 1st page')).toBe('On 1st Page');
    expect(pageWord(' On  3rd Page ')).toBe('On 3rd Page');
    expect(pageWord('DISAPPEARED')).toBe('Disappeared');
    expect(pageWord('#VALUE!')).toBe('');
    expect(pageWord('On 7th Page')).toBe('On 7th Page');
  });

  it('the spans must make sense before a week is saved', () => {
    const w = (pf: string, pt: string, cf: string, ct: string) => ({ previous: { from: pf, to: pt }, current: { from: cf, to: ct } });
    const today = '2027-01-02';
    expect(spanProblem(w('2026-10-08', '2026-10-14', '2026-10-15', '2026-10-21'), today)).toBeNull();
    expect(spanProblem(w('2026-10-08', '2026-10-15', '2026-10-15', '2026-10-21'), today)).toMatch(/must end before the current one starts/);
    expect(spanProblem(w('2026-10-08', '2026-10-14', '2026-10-21', '2026-10-15'), today)).toMatch(/cannot end before it starts/);
    expect(spanProblem(w('2026-08-01', '2026-10-14', '2026-10-15', '2026-10-21'), today)).toMatch(/at most 31 days/);
    expect(spanProblem(w('2026-12-27', '2027-01-02', '2027-01-03', '2027-01-09'), today)).toMatch(/after today/);
    expect(spanProblem(w('2026-10-08', '2026-10-14', '2026-10-15', 'soon'), today)).toBe('Type the four dates');
  });

  it('a URL is kept only as a web address: a bare domain gets https://, anything else is left out', async () => {
    const r = await readSeoReport(await build072({ keywords: [{ number: 1, keyword: 'condo pattaya', rows: [
      [5, 4, 3, 0, 'On 1st Page', 'globaltopgroup.com/properties/the-cloud/'],
      [6, 7, 2, 0, 'On 1st Page', { text: 'click here', hyperlink: 'javascript:alert(1)' }],
      [8, 9, 1, 0, 'On 1st Page', 'see the cloud page'],
    ] }] }));
    expect(r.keywords[0].rows.map((x) => [x.url, x.current])).toEqual([[CLOUD, 4], [null, 7], [null, 9]]);
  });

  it('files that are not the report are refused in words', async () => {
    await expect(readSeoReport(Buffer.alloc(0))).rejects.toThrow(new ReportFileError('The file is empty'));
    await expect(readSeoReport(Buffer.from('%PDF-1.7 ...'))).rejects.toThrow(/Only an Excel file \(\.xlsx\)/);
    await expect(readSeoReport(Buffer.from('PK\u0003\u0004 not really a zip'))).rejects.toThrow(/could not be opened as an Excel workbook/);
    const other = new ExcelJS.Workbook();
    other.addWorksheet('Budget').getCell('A1').value = 'Keywords';
    await expect(readSeoReport(Buffer.from(await other.xlsx.writeBuffer()))).rejects.toThrow(/No sheet in this file has the report's headings/);
    await expect(readSeoReport(await build072({ without: 'keyword' }))).rejects.toThrow(/No sheet in this file has the report's headings/);
    // a heading that is only its dates is found by the group word above it
    const dated = await readSeoReport(await build072({ currentHead: '(015/10/2026 TO 21/10/26)', previousHead: '08/10/2026 - 14/10/2026' }));
    expect(dated.windows).toEqual({ previous: { from: '2026-10-08', to: '2026-10-14' }, current: { from: '2026-10-15', to: '2026-10-21' } });
    await expect(readSeoReport(await build072({ keywords: [] }))).rejects.toThrow(/has the report's headings but no keyword under them/);
  });

  it('this app\'s own Excel download reads back as the same week (Not in Google, New and a dash are no value)', async () => {
    const at = (page: string, position: number, impressions = 1, clicks = 0): GscRow => ({ page, position, impressions, clicks });
    const results = [
      compareKeyword(1, 'investment property thailand', [], [at(CLOUD, 4.1, 16), at(GUIDE, 10.5, 4)]),
      compareKeyword(2, 'condo sale pattaya', [at(CLOUD, 2.3)], [at(CLOUD, 3, 10, 1)]),
      compareKeyword(3, 'the best central pattaya', [], []),
      compareKeyword(4, 'condo for rent in pattaya', [at(CLOUD, 6), at(GUIDE, 3)], [at(CLOUD, 6.5, 2)]),
      compareKeyword(39, 'ที่พัก พัทยา', [at(KNOW, 14)], [at(KNOW, 2.9, 8, 2)]),
    ];
    const w = windowsEnding('2026-12-27');
    const back = await readSeoReport(await toXlsx(toSheet(results, w)));
    expect(back.site).toBe(SITE);
    expect(back.windows).toEqual(w);
    expect(back.keywords).toEqual(results);
  });
});

// ── the service ──────────────────────────────────────────────────────────────────────────────────

const SAT_2_JAN = Date.parse('2027-01-02T03:00:00Z'); // 10:00 Bangkok
const manager = { id: 'u-mg', role: 'manager', activeRole: 'manager' };
const marketing = { id: 'u-mk', role: 'marketing', activeRole: 'marketing' };

class FakeGsc implements SearchConsoleClient {
  connection: Connection = { ok: false, reason: 'no_access', detail: 'not added yet' };
  data: Record<string, GscRow[]> = {};
  async connect() { return this.connection; }
  async hasDay() { return true; }
  async query(_s: string, keyword: string, from: string) {
    if (!this.connection.ok) throw new NotConnectedError('no_access', 'not added');
    return this.data[`${keyword}|${from}`] ?? [];
  }
}

function make(keywords: readonly string[] = ['investment property thailand', 'condo sale pattaya']) {
  const store = new MemorySeoRankingStore(keywords);
  const gsc = new FakeGsc();
  const svc = new SeoRankingService(store, gsc);
  svc.now = () => SAT_2_JAN;
  return { store, gsc, svc };
}
const upload = async (o?: BuildOptions, name = 'Keywords_Ranking_072_GlobalTopGroup.xlsx') => ({ buffer: await build072(o), originalname: name, size: 1 });

describe('importing a report', () => {
  it('a dry run says what was read and saves nothing', async () => {
    const { svc, store } = make();
    const p = await svc.importReport(manager, await upload(), { dryRun: '1' });
    expect(p).toMatchObject({
      dryRun: true, fileName: 'Keywords_Ranking_072_GlobalTopGroup.xlsx', sheetName: 'Keywords Ranking 072', site: SITE,
      fromFile: { weekFrom: '2026-10-15', weekTo: '2026-10-21', prevFrom: '2026-10-08', prevTo: '2026-10-14', currentText: expect.stringContaining('015/10/2026') },
      week: { weekFrom: '2026-10-15', weekTo: '2026-10-21', prevFrom: '2026-10-08', prevTo: '2026-10-14' },
      problem: null, existing: null, canSave: true, keywordCount: 11, rowCount: 18, blankRows: 7,
      notInList: 9, // every keyword shows; only two are in the Keywords list, and none is added to it
    });
    expect('keywords' in p && p.keywords).toHaveLength(10);
    expect(store.wks).toHaveLength(0);
    expect((await svc.keywords()).map((k) => k.keyword)).toEqual(['investment property thailand', 'condo sale pattaya']);
  });

  it('the spans can be corrected before saving, and wrong ones are said in words', async () => {
    const { svc } = make();
    const fixed = await svc.importReport(manager, await upload(), { dryRun: 'true', weekFrom: '2026-10-16', weekTo: '2026-10-22', prevFrom: '2026-10-09', prevTo: '2026-10-15' });
    expect(fixed).toMatchObject({ week: { weekFrom: '2026-10-16', weekTo: '2026-10-22', prevFrom: '2026-10-09', prevTo: '2026-10-15' }, problem: null, canSave: true });
    const overlap = await svc.importReport(manager, await upload(), { dryRun: '1', prevTo: '2026-10-15' });
    expect(overlap).toMatchObject({ problem: expect.stringMatching(/must end before/), canSave: false });
    await expect(svc.importReport(manager, await upload(), { prevTo: '2026-10-15' })).rejects.toThrow(/must end before/);
  });

  it('dates the headings do not give must be typed', async () => {
    const { svc } = make();
    const f = await upload({ previousHead: 'Last Time Report Position', currentHead: 'Current Position, 07 Days' });
    expect(await svc.importReport(manager, f, { dryRun: '1' })).toMatchObject({
      week: { weekFrom: null, weekTo: null, prevFrom: null, prevTo: null }, problem: expect.stringMatching(/could not be read from the file/), canSave: false,
    });
    await expect(svc.importReport(manager, f, {})).rejects.toThrow(/could not be read from the file/);
    const out = await svc.importReport(manager, f, { weekFrom: '2026-10-15', weekTo: '2026-10-21', prevFrom: '2026-10-08', prevTo: '2026-10-14' });
    expect(out).toMatchObject({ status: 'imported', weekTo: '2026-10-21' });
  });

  it('saved: the week is "imported", by the uploader, and reads like a fetched one', async () => {
    const { svc, store } = make();
    const out = await svc.importReport(manager, await upload(), {});
    expect(out).toEqual({ status: 'imported', weekTo: '2026-10-21', replaced: null, summary: expect.objectContaining({ keywords: 11, onPage1: 5 }) });
    expect(store.wks[0]).toMatchObject({
      site: SITE, weekFrom: '2026-10-15', weekTo: '2026-10-21', prevFrom: '2026-10-08', prevTo: '2026-10-14',
      status: 'imported', error: null, keywordCount: 11, runById: 'u-mg', ranAt: new Date(SAT_2_JAN),
    });
    // the page lists it, shows it, and draws and downloads it in the template's layout
    const meta = await svc.meta(marketing);
    expect(meta.connection.connected).toBe(false); // shown while Search Console is not connected
    expect(meta.weeks).toEqual([expect.objectContaining({ weekTo: '2026-10-21', status: 'imported', keywordCount: 11 })]);
    const w = await svc.week('2026-10-21');
    expect(w.week.status).toBe('imported');
    expect(w.keywords).toHaveLength(11);
    expect(w.summary).toMatchObject({ keywords: 11, up: 1, down: 6, new: 4, gone: 4 });
    const { name, sheet } = await svc.sheet('2026-10-21');
    expect(name).toBe('Keywords_Ranking_011_globaltopgroup.com_15-10-2026_to_21-10-2026');
    expect(sheet.subtitle).toBe(`15/10/2026 to 21/10/2026 compared with 08/10/2026 to 14/10/2026. ${IMPORTED_SOURCE}`);
    expect(sheet.columns[2].label).toBe('(08/10/2026 to 14/10/2026), Last Time Report Position (Last 07 Days Data)');
    expect(sheet.columns[3].label).toBe('(15/10/2026 to 21/10/2026), Current Position, 07 Days');
    const rent = sheet.blocks.find((b) => b.keyword === 'condo for rent in pattaya')!;
    expect(rent.rows.map((r) => r.map((c) => c.text))).toEqual([
      ['6', '6.5', '0.5', '2', '0', '0%', 'On 1st Page', CLOUD, 'Title changed 12 Oct'],
      ['3', 'Not in Google this week', '—', '0', '0', '0%', 'Disappeared', '', ''],
    ]);
    const xlsx = await svc.excel('2026-10-21');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.buffer as unknown as ExcelJS.Buffer);
    const cells: string[] = [];
    wb.worksheets[0].eachRow((r) => r.eachCell((c) => { cells.push(String(c.text)); }));
    expect(cells.join('|')).toContain('condo for rent in pattaya');
    expect(cells.join('|')).not.toMatch(/#VALUE!|N\/A|NaN|undefined/);
  });

  it('importing the same week again replaces the earlier import', async () => {
    const { svc, store } = make();
    await svc.importReport(manager, await upload(), {});
    const again = await svc.importReport(manager, await upload({ keywords: SHEET.slice(0, 3) }), { dryRun: '1' });
    expect(again).toMatchObject({ existing: { status: 'imported' }, canSave: true, keywordCount: 3 });
    expect(await svc.importReport(manager, await upload({ keywords: SHEET.slice(0, 3) }), {})).toMatchObject({ replaced: 'imported' });
    expect(store.wks).toHaveLength(1);
    expect(store.wks[0].keywordCount).toBe(3);
  });

  it('Google\'s figures win: an import never replaces a fetched week', async () => {
    const { svc, store, gsc } = make();
    gsc.connection = { ok: true, siteUrl: 'sc-domain:globaltopgroup.com' };
    await svc.runByHand(manager, '2026-12-27');
    expect(store.wks[0].status).toBe('ready');
    const f = await upload({ previousHead: '(14/12/2026 TO 20/12/26)', currentHead: '(21/12/2026 TO 27/12/26)' });
    expect(await svc.importReport(manager, f, { dryRun: '1' })).toMatchObject({ existing: { status: 'ready' }, canSave: false, problem: null });
    await expect(svc.importReport(manager, f, {})).rejects.toThrow(/figures for the week ending 2026-12-27 are in already/);
    expect(store.wks[0].status).toBe('ready');
  });

  it('and a fetch of that week replaces an imported one; a fetch that fails leaves it as it is', async () => {
    const { svc, store, gsc } = make();
    const f = await upload({ previousHead: '(14/12/2026 TO 20/12/26)', currentHead: '(21/12/2026 TO 27/12/26)' });
    await svc.importReport(manager, f, {});
    // not connected: the daily check of the due week (21-27 Dec) fails, the imported figures stay
    expect(await svc.daily()).toMatchObject({ status: 'failed', weekTo: '2026-12-27' });
    expect(store.wks[0]).toMatchObject({ status: 'imported', keywordCount: 11 });
    expect((await svc.week('2026-12-27')).week.status).toBe('imported');
    // connected: Google's own figures take the week's place
    gsc.connection = { ok: true, siteUrl: 'sc-domain:globaltopgroup.com' };
    expect(await svc.daily()).toMatchObject({ status: 'ready', weekTo: '2026-12-27' });
    expect(store.wks[0]).toMatchObject({ status: 'ready', keywordCount: 2, runById: null });
    expect(await svc.daily()).toEqual({ status: 'already', weekTo: '2026-12-27' });
  });

  it('only managers import, as only they fetch', async () => {
    const { svc, store } = make();
    await expect(svc.importReport(marketing, await upload(), { dryRun: '1' })).rejects.toThrow('Only a manager can import a report');
    await expect(svc.importReport(marketing, await upload(), {})).rejects.toThrow('Only a manager can import a report');
    expect(store.wks).toHaveLength(0);
    expect((await svc.meta(marketing)).canRun).toBe(false);
  });

  it('a missing file, another kind of file, too big a file or another site\'s report is refused in words', async () => {
    const { svc } = make();
    await expect(svc.importReport(manager, undefined, {})).rejects.toThrow('Pick the Keywords Ranking file (.xlsx)');
    await expect(svc.importReport(manager, { buffer: Buffer.alloc(0), originalname: 'x.xlsx' }, {})).rejects.toThrow('Pick the Keywords Ranking file (.xlsx)');
    await expect(svc.importReport(manager, { ...(await upload()), originalname: 'Keywords_Ranking_072.pdf' }, {})).rejects.toThrow(/Only an Excel file \(\.xlsx\)/);
    await expect(svc.importReport(manager, { buffer: Buffer.from('%PDF-1.7'), originalname: 'report.xlsx' }, {})).rejects.toThrow(/Only an Excel file/);
    await expect(svc.importReport(manager, { buffer: Buffer.alloc(IMPORT_MAX_BYTES + 1), originalname: 'big.xlsx' }, {})).rejects.toThrow('The file is larger than 20 MB');
    await expect(svc.importReport(manager, await upload({ site: 'Othersite.co.th' }), { dryRun: '1' })).rejects.toThrow('This report is about othersite.co.th, not globaltopgroup.com');
  });
});

// ── the table, the store, the route ──────────────────────────────────────────────────────────────

describe('the week table takes "imported": no new table or column', () => {
  it('the status CHECK is widened, between the table and its index, the seed still last', () => {
    const list = [...SEO_RANKING_MIGRATION_STATEMENTS];
    const table = list.findIndex((s) => s.startsWith('CREATE TABLE IF NOT EXISTS "seo_ranking_weeks"'));
    const drop = list.indexOf(SEO_WEEK_STATUS_STATEMENTS[0]);
    const add = list.indexOf(SEO_WEEK_STATUS_STATEMENTS[1]);
    expect([drop, add]).toEqual([table + 1, table + 2]);
    expect(list[add + 1]).toMatch(/^CREATE UNIQUE INDEX IF NOT EXISTS "seo_ranking_weeks_site_week_to_key"/);
    expect(list[list.length - 1]).toMatch(/^INSERT INTO "seo_keywords"/);
    expect(SEO_WEEK_STATUS_STATEMENTS).toEqual([
      'ALTER TABLE "seo_ranking_weeks" DROP CONSTRAINT IF EXISTS "seo_ranking_weeks_status_check"',
      `ALTER TABLE "seo_ranking_weeks" ADD CONSTRAINT "seo_ranking_weeks_status_kinds_check" CHECK ("status" IN ('ready','failed','imported'))`,
    ]);
    expect(WEEK_STATUS_CHECK).toBe('seo_ranking_weeks_status_kinds_check');
    // nothing else: no column, no table, no row touched
    expect(SEO_WEEK_STATUS_STATEMENTS.join('\n')).not.toMatch(/ADD COLUMN|CREATE TABLE|INSERT|UPDATE|DELETE/i);
  });

  it('the start-up skipper reads both: the old check forgotten, the new one added once and then skipped', () => {
    expect(parseRemoval(SEO_WEEK_STATUS_STATEMENTS[0])).toEqual({
      kind: 'forget', relations: ['seo_ranking_weeks_status_check'], constraints: [{ table: 'seo_ranking_weeks', name: 'seo_ranking_weeks_status_check' }],
    });
    expect(parseCreateIfMissing(SEO_WEEK_STATUS_STATEMENTS[1])).toEqual({ kind: 'constraint', table: 'seo_ranking_weeks', name: WEEK_STATUS_CHECK });
  });

  it('"already exists" on the new check is what it wants; any other error still stops the rest', async () => {
    const ran: string[] = [];
    await applySeoRankingMigrations({
      $executeRawUnsafe: async (sql: string) => {
        ran.push(sql);
        if (sql === SEO_WEEK_STATUS_STATEMENTS[1]) throw new Error(`constraint "${WEEK_STATUS_CHECK}" for relation "seo_ranking_weeks" already exists`);
        return 0;
      },
    });
    expect(ran).toEqual([...SEO_RANKING_MIGRATION_STATEMENTS]);
    const db = { $executeRawUnsafe: async (sql: string) => { if (sql === SEO_WEEK_STATUS_STATEMENTS[1]) throw new Error('permission denied'); return 0; } };
    await expect(applySeoRankingMigrations(db)).rejects.toThrow('permission denied');
    const early = { $executeRawUnsafe: async (sql: string) => { if (sql === SEO_WEEK_STATUS_STATEMENTS[0]) throw new Error('relation "x" already exists'); return 0; } };
    await expect(applySeoRankingMigrations(early)).rejects.toThrow('already exists');
  });

  it('the database store reads "imported" back as itself; anything unknown is still failed', () => {
    const rec = (status: string) => ({
      site: SITE, weekFrom: toDbDay('2026-10-15'), weekTo: toDbDay('2026-10-21'), prevFrom: toDbDay('2026-10-08'), prevTo: toDbDay('2026-10-14'),
      status, error: null, keywordCount: 1, ranAt: new Date(0), runById: 'u-mg',
    });
    expect(headOf(rec('imported'))).toMatchObject({ status: 'imported', weekFrom: '2026-10-15', runById: 'u-mg' });
    expect(headOf(rec('ready')).status).toBe('ready');
    expect(headOf(rec('odd')).status).toBe('failed');
  });

  it('schema.prisma says so beside the column', () => {
    const schema = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');
    expect(schema).toMatch(/status\s+String \/\/ ready \| failed \| imported/);
  });
});

describe('the route', () => {
  const proto = SeoRankingController.prototype as unknown as Record<string, object>;

  it('POST /seo-ranking/import takes one .xlsx upload (memory, at most 20 MB), for the page\'s people; the service lets managers in', () => {
    expect(Reflect.getMetadata('path', proto.importReport)).toBe('import');
    expect(Reflect.getMetadata('method', proto.importReport)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata('__interceptors__', proto.importReport)).toHaveLength(1);
    expect(Reflect.getMetadata(ROLES_KEY, SeoRankingController)).toEqual([...CONTENT_ROLES]);
    const src = readFileSync(join(__dirname, '..', '..', 'src', 'seo-ranking', 'seo-ranking.controller.ts'), 'utf8');
    expect(src).toContain("@UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: IMPORT_MAX_BYTES } }))");
    expect(IMPORT_MAX_BYTES).toBe(20 * 1024 * 1024);
  });

  it('hands the file and the form fields to the service', async () => {
    const seen: unknown[] = [];
    const ctl = new SeoRankingController({ importReport: async (...a: unknown[]) => { seen.push(a); return 'ok'; } } as never);
    const file = { buffer: Buffer.from('x'), originalname: 'a.xlsx' };
    expect(await ctl.importReport(manager as never, file, { dryRun: '1', weekTo: '2026-10-21' })).toBe('ok');
    expect(seen).toEqual([[manager, file, { dryRun: '1', weekTo: '2026-10-21' }]]);
  });
});

// ── the page ─────────────────────────────────────────────────────────────────────────────────────

describe('the page: Import report', () => {
  const web = (p: string) => readFileSync(join(__dirname, '../../../web/src/pages/marketing/seo', p), 'utf8');
  const page = web('SeoRankingPage.tsx');
  const dialog = web('SeoImportDialog.tsx');
  const api = web('seoApi.ts');

  it('an Import report button beside Fetch, for the same people (managers)', () => {
    expect(page).toContain("import SeoImportDialog from './SeoImportDialog';");
    const btn = page.indexOf('<Button size="small" variant="outlined" startIcon={<UploadFileRoundedIcon />} onClick={() => setImportOpen(true)}');
    expect(btn).toBeGreaterThan(-1);
    const guard = page.lastIndexOf('{meta?.canRun && (', btn);
    expect(guard).toBeGreaterThan(-1);
    expect(btn - guard).toBeLessThan(200); // the button sits right inside the managers-only guard
    expect(page.indexOf("{fetchWeek ? 'Fetch again' : 'Fetch now'}")).toBeGreaterThan(btn);
    expect(page).toContain('<SeoImportDialog open={importOpen}');
    expect(page).toContain('setWeek(weekTo); void loadMeta();'); // the imported week is shown at once
  });

  it('an imported week is listed and shown like a fetched one, marked Imported with the file\'s dates', () => {
    expect(page).toContain('.filter(hasFigures)');
    expect(webHasFigures({ status: 'imported' })).toBe(true);
    expect(webHasFigures({ status: 'ready' })).toBe(true);
    expect(webHasFigures({ status: 'failed' })).toBe(false);
    expect(page).toContain('label="Imported"');
    expect(page).toContain("{w.status === 'imported' ? ' · Imported' : ''}");
    expect(page).toContain("from the SEO team's own report, not fetched from Google");
    // "Fetch again" is for a fetched week; on an imported one it fetches the week due
    expect(page).toContain("const fetchWeek = shownWeek?.status === 'ready' ? shownWeek : null;");
  });

  it('the not-connected box says imported reports can be used meanwhile', () => {
    expect(page).toContain('Meanwhile, imported reports can be used');
    expect(page).toContain("title={meta.connection.connected ? 'No week fetched yet' : 'No report yet: Search Console is not connected'}");
    expect(page).toContain('importLabel="Import report"');
  });

  it('the dialog: an .xlsx, a preview with the two spans to correct, then Save', () => {
    expect(dialog).toContain('accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"');
    expect(dialog).toContain('seoApi.previewImport(f, typed)');
    expect(dialog).toContain('seoApi.saveImport(file, spans)');
    for (const k of ['weekFrom', 'weekTo', 'prevFrom', 'prevTo']) expect(dialog).toContain(`day('${k}'`);
    expect(dialog).toContain('type="date"');
    expect(dialog).toContain('{preview.keywordCount} keywords · {preview.rowCount} URL rows');
    expect(dialog).toContain('fullScreen={phone}');
    expect(dialog + page).not.toMatch(/#VALUE!|'N\/A'|"N\/A"/);
  });

  it('the calls: one route, the file in "file", dryRun for the preview', () => {
    expect(api).toContain("fd.append('file', file);");
    expect(api).toContain("if (dryRun) fd.append('dryRun', '1');");
    expect(api.match(/'\/seo-ranking\/import'/g)).toHaveLength(2);
  });
});
