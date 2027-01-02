/**
 * "Import a report" (owner, 2027-01-02): the SEO team's own weekly sheet ("Keywords Ranking 072 ...
 * GlobalTopGroup Google Search", made by hand in Excel) read into the report's own week shape, so the
 * page shows its figures in the usual sheet view, summary, PDF and Excel while Search Console is not
 * connected. A week read from a file is stored as status "imported"; a real fetch of the same week
 * replaces it (the service).
 *
 * The file is read the way the team writes it, not the way this app would:
 *  - the columns are found by their headings, anywhere in the first rows (Number, Keywords, the two
 *    weeks' positions, Diff, Impression, Clicks, CRT or CTR, Page, URLs, Note), so a title row or an
 *    empty first column does not matter;
 *  - a keyword has one row per URL, with its Number and Keywords cells merged over them, or left empty
 *    under the first one;
 *  - N/A, #VALUE! and other error values, a dash and an empty cell are "no value"; a position is a
 *    number above 0;
 *  - the two weeks' dates are read from their headings as written there: "(08/10/2026 TO 14/10/26)",
 *    "(015/10/2026 TO 21/10/26)". The person importing sees them and can correct them before saving.
 *
 * Worked out here rather than read: the Diff is the current position minus the earlier one, and only
 * when both weeks have a position. The sheet's own Diff is a formula that gives the current position
 * when the earlier cell is empty (4.1 for a URL new this week) and #VALUE! for N/A, so it is not used.
 * A blank Impression or Clicks cell is 0, as the sheet's own CTR formula counts it. The Page words
 * ("On 1st Page", "Unchanged", "Disappeared") are kept as the team wrote them.
 *
 * The keywords are the file's, whatever the Keywords list holds: an imported week shows them all and
 * nothing is added to the list.
 */
import ExcelJS from 'exceljs';
import {
  DISAPPEARED, UNCHANGED, addDays, ctrOf, pageLabel, round1,
  type KeywordResult, type Move, type Span, type UrlRow, type Windows,
} from './seo-ranking.rules';

/** The biggest file taken (the upload itself is cut off there too). */
export const IMPORT_MAX_BYTES = 20 * 1024 * 1024;
/** Rows read under the headings at most: the team's sheet has about 250. */
const MAX_ROWS = 20_000;
/** Columns and rows looked through for the headings. */
const MAX_COLS = 60;
const HEAD_ROWS = 40;
/** The longest span a week of the report may cover. */
export const SPAN_MAX_DAYS = 31;

/** A file the report cannot be read from; the message says why, in words for the person importing. */
export class ReportFileError extends Error {}

export interface ImportedReport {
  /** The site the sheet names in its headings ("Globaltopgroup.com"), lower case; null if none. */
  site: string | null;
  sheetName: string;
  /** Each week's span as read from its heading, and the heading as written. */
  previous: { span: Span | null; text: string };
  current: { span: Span | null; text: string };
  /** Both spans, when both headings could be read. */
  windows: Windows | null;
  keywords: KeywordResult[];
  /** URL rows kept. */
  rowCount: number;
  /** Empty rows left out (no URL, no position, no figure, no note). */
  blankRows: number;
}

// ── cells ────────────────────────────────────────────────────────────────────────────────────────

type Cell = ExcelJS.Cell;

/** A cell's value, merged cells read from their first cell and formulas by their result. */
function valueOf(c: Cell): unknown {
  const m = c.isMerged && c.master ? c.master : c;
  let v: unknown = m.value;
  if (v && typeof v === 'object' && ('formula' in v || 'sharedFormula' in v)) v = (v as { result?: unknown }).result;
  return v;
}

function textOfValue(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as { richText?: Array<{ text?: string }>; text?: unknown; error?: unknown };
    if (Array.isArray(o.richText)) return o.richText.map((r) => r?.text ?? '').join('');
    if ('error' in o) return String(o.error ?? '');
    if (o.text != null) return textOfValue(o.text);
  }
  return '';
}

const textOf = (c: Cell) => textOfValue(valueOf(c)).replace(/\s+/g, ' ').trim();
/** A merged cell other than its first: part of the one above. */
const isFollower = (c: Cell) => c.isMerged && !!c.master && c.master.address !== c.address;

/** Excel's error values and "N/A": the team's sheet shows them where Google had nothing. */
const ERROR_VALUE = /^(n\/?a|#value!|#n\/a|#div\/0!|#ref!|#name\?|#num!|#null!|#error!?|-|\u2013|\u2014)$/i;
/** Words that mean "no value" in a figure's cell, in the team's sheet and in this app's own download. */
const NO_VALUE = /^(n\/?a|#value!|#n\/a|#div\/0!|#ref!|#name\?|#num!|#null!|#error!?|-|\u2013|\u2014|not in google( this week)?|new)?$/i;

function numberOf(c: Cell): number | null {
  const v = valueOf(c);
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = textOfValue(v).replace(/[\s,]/g, '');
  if (NO_VALUE.test(t)) return null;
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

/** A Google position: a number above 0, one decimal. */
function positionOf(c: Cell): number | null {
  const n = numberOf(c);
  return n != null && n > 0 ? round1(n) : null;
}

/** Impressions or clicks: a whole number, 0 when the cell is blank. */
function countOf(c: Cell | null): number {
  const n = c ? numberOf(c) : null;
  return n != null && n >= 0 ? Math.round(n) : 0;
}

/**
 * The CTR as a percentage, when the cell says plainly that it is one ("5%", or a number shown as a
 * percentage); null otherwise, and the caller works it out from the clicks and impressions.
 */
function percentOf(c: Cell | null): number | null {
  if (!c) return null;
  const v = valueOf(c);
  const m = c.isMerged && c.master ? c.master : c;
  if (typeof v === 'number') return Number.isFinite(v) && /%/.test(String(m.numFmt ?? '')) ? round1(v * 100) : null;
  const t = textOfValue(v).replace(/\s/g, '');
  const p = /^(-?\d+(?:\.\d+)?)%$/.exec(t);
  return p ? round1(Number(p[1])) : null;
}

/**
 * A page's address: the cell's link, or its text when that is one ("globaltopgroup.com/x/" gets
 * https://). Only http(s): the address is a link in the page, the PDF and the Excel download.
 */
function urlOf(c: Cell | null): string | null {
  if (!c) return null;
  const v = valueOf(c);
  const link = v && typeof v === 'object' && 'hyperlink' in v ? String((v as { hyperlink?: unknown }).hyperlink ?? '').trim() : '';
  if (/^https?:\/\/\S+$/i.test(link)) return link;
  const t = textOf(c);
  if (/^https?:\/\/\S+$/i.test(t)) return t;
  if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/\S*)?$/i.test(t)) return `https://${t}`;
  return null;
}

const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th'];

/** The Page words as the team wrote them, in the report's own spelling when they are its words. */
export function pageWord(raw: string): string {
  const s = raw.replace(/\s+/g, ' ').trim();
  if (!s || NO_VALUE.test(s)) return '';
  const on = /^on (?:the )?(\d+)(?:st|nd|rd|th)? page$/i.exec(s);
  if (on && Number(on[1]) >= 1 && Number(on[1]) <= 5) return `On ${ORDINAL[Number(on[1]) - 1]} Page`;
  if (/^disappeared$/i.test(s)) return DISAPPEARED;
  if (/^unchanged$/i.test(s)) return UNCHANGED;
  return s;
}

// ── the two weeks' dates ─────────────────────────────────────────────────────────────────────────

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (s: unknown): s is string => typeof s === 'string' && DAY_RE.test(s)
  && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/**
 * One day as the sheet writes it: day/month/year, the day or month with an extra leading zero
 * ("015/10/2026"), the year in two digits ("21/10/26") or in the Buddhist era ("21/10/2569").
 */
export function sheetDay(d: string, m: string, y: string): string | null {
  const day = Number(d);
  const month = Number(m);
  let year = Number(y);
  if (y.length === 2) year += 2000;
  else if (y.length !== 4) return null;
  if (year > 2400) year -= 543;
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isDay(iso) ? iso : null;
}

const DATE_IN_TEXT = /(\d{1,3})\s*[/.-]\s*(\d{1,3})\s*[/.-]\s*(\d{4}|\d{2})(?!\d)/g;

/** The span a heading names: its first two days, "(08/10/2026 TO 14/10/26)". Null if it has fewer, or they run backwards. */
export function spanFromText(text: string): Span | null {
  const days: string[] = [];
  for (const m of text.matchAll(DATE_IN_TEXT)) {
    const d = sheetDay(m[1], m[2], m[3]);
    if (d) days.push(d);
    if (days.length === 2) break;
  }
  if (days.length < 2 || days[0] > days[1]) return null;
  return { from: days[0], to: days[1] };
}

/** Why two spans cannot be a week of the report, in words; null when they can. */
export function spanProblem(w: Windows, today: string): string | null {
  const all = [w.previous.from, w.previous.to, w.current.from, w.current.to];
  if (!all.every(isDay)) return 'Type the four dates';
  if (w.previous.from > w.previous.to || w.current.from > w.current.to) return 'A span cannot end before it starts';
  for (const s of [w.previous, w.current]) {
    if (s.to > addDays(s.from, SPAN_MAX_DAYS - 1)) return `A span can be at most ${SPAN_MAX_DAYS} days`;
  }
  if (w.previous.to >= w.current.from) return 'The earlier span (Initial Ranking) must end before the current one starts';
  if (w.current.to > today) return 'The current span cannot end after today';
  return null;
}

// ── the headings ─────────────────────────────────────────────────────────────────────────────────

export type Field = 'number' | 'keyword' | 'initial' | 'current' | 'diff' | 'impressions' | 'clicks' | 'ctr' | 'page' | 'url' | 'note';
type Columns = Partial<Record<Field, number>>;

const label = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** A column heading's field. */
function fieldOf(own: string): Field | null {
  if (/^keywords?$/.test(own)) return 'keyword';
  if (/^(number|no\.?|#)$/.test(own)) return 'number';
  if (/^diff(erence)?$/.test(own)) return 'diff';
  if (/^impressions?$/.test(own)) return 'impressions';
  if (/^clicks?$/.test(own)) return 'clicks';
  if (/^(ctr|crt)%?$/.test(own)) return 'ctr';
  if (/^page$/.test(own)) return 'page';
  if (/^urls?$/.test(own)) return 'url';
  if (/^notes?:?$/.test(own)) return 'note';
  if (/last time|initial|previous|last week/.test(own)) return 'initial';
  if (/current|this week/.test(own)) return 'current';
  return null;
}

/** A group heading's field, for a column whose own heading says nothing the report knows. */
function groupFieldOf(above: string): Field | null {
  if (/^initial ranking$/.test(above)) return 'initial';
  if (/^current ranking$/.test(above)) return 'current'; // the first column under it: its others have headings of their own
  if (/^ranking comparison$/.test(above)) return 'page';
  if (/^target page$/.test(above)) return 'url';
  if (/^notes?:?$/.test(above)) return 'note';
  return null;
}

const COLUMN_WORDS = new Set<Field>(['diff', 'impressions', 'clicks', 'ctr', 'page', 'url']);

interface Head { row: number; cols: Columns; initialText: string; currentText: string; site: string | null }

function findHead(ws: ExcelJS.Worksheet): Head | null {
  const lastCol = Math.min(Math.max(ws.columnCount, 1), MAX_COLS);
  const lastRow = Math.min(ws.rowCount, HEAD_ROWS);
  for (let r = 1; r <= lastRow; r++) {
    const own = Array.from({ length: lastCol }, (_, i) => label(textOf(ws.getCell(r, i + 1))));
    if (!own.some((t) => t === 'keyword' || t === 'keywords')) continue;
    if (own.filter((t) => { const f = fieldOf(t); return f != null && COLUMN_WORDS.has(f); }).length < 3) continue;
    const above = r > 1 ? Array.from({ length: lastCol }, (_, i) => label(textOf(ws.getCell(r - 1, i + 1)))) : [];
    const cols: Columns = {};
    own.forEach((t, i) => {
      const f = fieldOf(t) ?? (above[i] ? groupFieldOf(above[i]) : null);
      if (f && cols[f] == null) cols[f] = i + 1;
    });
    // headings that are only the dates, with no group word above: left to right, Initial then Current
    const taken = new Set(Object.values(cols));
    const dated = own.map((t, i) => ({ col: i + 1, span: spanFromText(t) })).filter((d) => d.span && !taken.has(d.col));
    for (const f of ['initial', 'current'] as const) {
      if (cols[f] == null && dated.length) cols[f] = (dated.shift() as { col: number }).col;
    }
    if (cols.keyword == null || cols.initial == null || cols.current == null) continue;
    return {
      row: r,
      cols,
      initialText: textOf(ws.getCell(r, cols.initial)),
      currentText: textOf(ws.getCell(r, cols.current)),
      site: siteIn(ws, r, lastCol),
    };
  }
  return null;
}

/** The site the sheet's top rows name ("Globaltopgroup.com"), not Google's own addresses. */
function siteIn(ws: ExcelJS.Worksheet, headRow: number, lastCol: number): string | null {
  for (let r = 1; r <= headRow; r++) {
    for (let c = 1; c <= lastCol; c++) {
      const t = textOf(ws.getCell(r, c));
      for (const m of t.matchAll(/(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})/gi)) {
        const host = m[1].toLowerCase().replace(/^www\./, '');
        if (!/(^|\.)google\.[a-z.]+$/.test(host)) return host;
      }
    }
  }
  return null;
}

// ── the rows ─────────────────────────────────────────────────────────────────────────────────────

interface Block { number: number | null; numberText: string; keyword: string; rows: UrlRow[]; blank: number }

function urlRow(ws: ExcelJS.Worksheet, r: number, cols: Columns): { row: UrlRow; blank: boolean; empty: boolean } {
  const cell = (f: Field) => (cols[f] != null ? ws.getCell(r, cols[f] as number) : null);
  // nothing at all in the row's own cells (a merged cell counts for its first row only)
  const empty = (Object.keys(cols) as Field[]).every((f) => { const c = cell(f) as Cell; return isFollower(c) || !textOf(c); });
  const initial = positionOf(cell('initial') as Cell);
  const current = positionOf(cell('current') as Cell);
  const impressions = countOf(cell('impressions'));
  const clicks = countOf(cell('clicks'));
  const word = pageWord(cell('page') ? textOf(cell('page') as Cell) : '');
  const url = urlOf(cell('url'));
  const note = cell('note') ? textOf(cell('note') as Cell) : '';
  let diff: number | null = null;
  let move: Move;
  if (initial != null && current != null) {
    diff = round1(current - initial);
    move = diff < 0 ? 'up' : diff > 0 ? 'down' : 'same';
  } else if (current != null) move = 'new';
  else if (initial != null || word === DISAPPEARED) move = 'gone';
  else move = 'none';
  const ctr = impressions > 0 ? (percentOf(cell('ctr')) ?? ctrOf(clicks, impressions)) : 0;
  const page = word || (current != null ? pageLabel(current) : move === 'gone' ? DISAPPEARED : UNCHANGED);
  const row: UrlRow = { url, initial, current, diff, impressions, clicks, ctr, move, page };
  if (note && !ERROR_VALUE.test(note)) row.note = note;
  const blank = !url && initial == null && current == null && impressions === 0 && clicks === 0 && !row.note && (!word || word === UNCHANGED);
  return { row, blank, empty };
}

const NOT_IN_GOOGLE_ROW: UrlRow = { url: null, initial: null, current: null, diff: null, impressions: 0, clicks: 0, ctr: 0, move: 'none', page: UNCHANGED };

function readRows(ws: ExcelJS.Worksheet, head: Head): { keywords: KeywordResult[]; blankRows: number } {
  const { cols } = head;
  const blocks: Block[] = [];
  let cur: Block | null = null;
  let stray = 0;
  const last = Math.min(ws.rowCount, head.row + MAX_ROWS);
  for (let r = head.row + 1; r <= last; r++) {
    const kwCell = ws.getCell(r, cols.keyword as number);
    const numCell = cols.number != null ? ws.getCell(r, cols.number) : null;
    const kw = textOf(kwCell);
    const num = numCell ? textOf(numCell) : '';
    if (/^keywords?$/i.test(kw)) continue; // a heading merged down over two rows
    const numFollows = !!numCell && isFollower(numCell);
    let joins = false;
    if (cur && !(kwCell.isMerged && !isFollower(kwCell))) { // a merged Keywords cell starts its own keyword
      if (isFollower(kwCell)) joins = true;
      else if (!kw) joins = !num || numFollows || num === cur.numberText;
      else if (!cur.keyword && (!num || numFollows || num === cur.numberText)) { cur.keyword = kw; joins = true; }
      else if (kw === cur.keyword && (!num || numFollows || num === cur.numberText)) joins = true;
    }
    const { row, blank, empty } = urlRow(ws, r, cols);
    if (empty && !isFollower(kwCell)) continue; // an empty row: not part of the table
    if (!joins) {
      if (!kw && !num) { if (!blank) stray += 1; continue; } // figures under no keyword: left out
      const n: number | null = /^\d+$/.test(num) ? Number(num) : null;
      cur = { number: n, numberText: num, keyword: kw, rows: [], blank: 0 };
      blocks.push(cur);
    }
    const b = cur as Block;
    if (blank) b.blank += 1;
    else b.rows.push(row);
  }
  let blankRows = stray;
  const keywords: KeywordResult[] = [];
  for (const b of blocks) {
    if (!b.keyword) { blankRows += b.rows.length + b.blank; continue; }
    const rows = b.rows.length ? b.rows : [{ ...NOT_IN_GOOGLE_ROW }];
    blankRows += b.rows.length ? b.blank : Math.max(0, b.blank - 1);
    keywords.push({ number: b.number ?? keywords.length + 1, keyword: b.keyword, rows });
  }
  return { keywords, blankRows };
}

// ── the file ─────────────────────────────────────────────────────────────────────────────────────

const isZip = (b: Buffer) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b; // "PK": .xlsx is a zip

/** The team's weekly sheet, from an .xlsx file. Throws a ReportFileError that says what is wrong. */
export async function readSeoReport(buffer: Buffer): Promise<ImportedReport> {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new ReportFileError('The file is empty');
  if (buffer.length > IMPORT_MAX_BYTES) throw new ReportFileError('The file is larger than 20 MB');
  if (!isZip(buffer)) throw new ReportFileError('Only an Excel file (.xlsx) can be imported. Save the sheet as .xlsx and try again.');
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new ReportFileError('The file could not be opened as an Excel workbook (.xlsx)');
  }
  for (const ws of wb.worksheets) {
    const head = findHead(ws);
    if (!head) continue;
    const { keywords, blankRows } = readRows(ws, head);
    if (!keywords.length) throw new ReportFileError(`The sheet "${ws.name}" has the report's headings but no keyword under them`);
    const previous = { span: spanFromText(head.initialText), text: head.initialText };
    const current = { span: spanFromText(head.currentText), text: head.currentText };
    return {
      site: head.site,
      sheetName: ws.name,
      previous,
      current,
      windows: previous.span && current.span ? { previous: previous.span, current: current.span } : null,
      keywords,
      rowCount: keywords.reduce((n, k) => n + k.rows.length, 0),
      blankRows,
    };
  }
  throw new ReportFileError(
    'No sheet in this file has the report\'s headings (Number, Keywords, the two weeks\' positions, Diff, Impression, Clicks, CTR, Page, URLs). Import the weekly Keywords Ranking sheet.',
  );
}
