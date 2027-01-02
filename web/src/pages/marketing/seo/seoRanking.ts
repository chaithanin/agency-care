/**
 * SEO keyword ranking report (owner, 2026-12-31): what the page shows, apart from how it looks.
 * The server decides every figure (api/src/seo-ranking/seo-ranking.rules.ts); this only searches,
 * filters and splits the sheet into PDF pages. No browser globals here: the tests import it.
 */

export type Move = 'up' | 'down' | 'same' | 'new' | 'gone' | 'none';

export interface UrlRow {
  url: string | null;
  initial: number | null;
  current: number | null;
  diff: number | null;
  impressions: number;
  clicks: number;
  ctr: number;
  move: Move;
  page: string;
  /** The team's own note, from an imported report. */
  note?: string;
}
export interface KeywordResult { number: number; keyword: string; rows: UrlRow[] }

/** ready = fetched from Search Console; imported = the SEO team's own sheet, read from Excel; failed = no figures. */
export type WeekStatus = 'ready' | 'failed' | 'imported';
export interface WeekHead {
  weekFrom: string; weekTo: string; prevFrom: string; prevTo: string;
  status: WeekStatus; error: string | null; keywordCount: number; ranAt: string; byHand: boolean;
}
/** A week the page can show: fetched or imported. */
export const hasFigures = (w: { status: WeekStatus }) => w.status === 'ready' || w.status === 'imported';
export interface Summary { keywords: number; onPage1: number; up: number; down: number; new: number; gone: number; notInGoogle: number; impressions: number; clicks: number }
export interface Connection { connected: boolean; sample: boolean; reason: string | null; text: string | null; detail: string | null }
export interface SeoMeta {
  site: string;
  connection: Connection;
  weeks: WeekHead[];
  due: { weekFrom: string; weekTo: string; prevFrom: string; prevTo: string };
  keywordCount: number;
  canRun: boolean;
  canEditKeywords: boolean;
  schedule: string;
}
export interface WeekResult { week: WeekHead; keywords: KeywordResult[]; summary: Summary }
export interface Keyword { id: string; number: number; keyword: string }

/** The two spans of an imported report, YYYY-MM-DD; null where they could not be read. */
export interface ImportSpans { weekFrom: string | null; weekTo: string | null; prevFrom: string | null; prevTo: string | null }
/** What the server read from a report file, before it is saved (POST /seo-ranking/import, dryRun). */
export interface ImportPreview {
  dryRun: true;
  fileName: string;
  sheetName: string;
  site: string;
  fromFile: ImportSpans & { currentText: string; previousText: string };
  week: ImportSpans;
  problem: string | null;
  existing: { status: WeekStatus; ranAt: string } | null;
  canSave: boolean;
  keywordCount: number;
  rowCount: number;
  blankRows: number;
  notInList: number;
  summary: Summary;
  keywords: KeywordResult[];
}
export interface ImportSaved { status: 'imported'; weekTo: string; replaced: WeekStatus | null; summary: Summary }

export type Tone = 'yellow' | 'orange' | 'red' | 'muted';
export interface SheetCell { text: string; tone?: Tone; link?: string }
export interface SheetGroup { label: string; span: number; tone?: 'green' | 'amber' }
export interface SheetColumn { key: string; label: string; width: number; tone?: 'green' | 'amber' }
export interface SheetBlock { number: number; keyword: string; rows: SheetCell[][] }
export interface Sheet { title: string; subtitle: string; groups: SheetGroup[]; columns: SheetColumn[]; blocks: SheetBlock[] }


// ── words ────────────────────────────────────────────────────────────────────────────────────────

export const NOT_IN_GOOGLE = 'Not in Google';
export const NOT_IN_GOOGLE_THIS_WEEK = 'Not in Google this week';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayOf = (s: string) => ({ d: Number(s.slice(8, 10)), m: MONTHS[Number(s.slice(5, 7)) - 1], y: s.slice(0, 4) });

/** 21–27 Dec 2026, 28 Dec 2026 – 3 Jan 2027 */
export function spanText(from: string, to: string): string {
  const a = dayOf(from); const b = dayOf(to);
  if (a.y !== b.y) return `${a.d} ${a.m} ${a.y} – ${b.d} ${b.m} ${b.y}`;
  if (a.m !== b.m) return `${a.d} ${a.m} – ${b.d} ${b.m} ${b.y}`;
  return `${a.d}–${b.d} ${b.m} ${b.y}`;
}
export const weekText = (w: { weekFrom: string; weekTo: string }) => spanText(w.weekFrom, w.weekTo);
export const prevText = (w: { prevFrom: string; prevTo: string }) => spanText(w.prevFrom, w.prevTo);

/** A position as the report writes it: 4.1, 6, 10.5. */
export const pos = (n: number) => String(Math.round(n * 10) / 10);

/** The movement in words for a phone line: "Up 11.1", "Down 0.7", "New", "Same", "Gone". */
export function moveText(r: UrlRow): string {
  switch (r.move) {
    case 'up': return `Up ${pos(Math.abs(r.diff ?? 0))}`;
    case 'down': return `Down ${pos(Math.abs(r.diff ?? 0))}`;
    case 'same': return 'Same';
    case 'new': return 'New';
    case 'gone': return 'Gone';
    default: return '—';
  }
}

// ── filters and search ───────────────────────────────────────────────────────────────────────────

export type Filter = 'all' | 'up' | 'down' | 'gone' | 'page1' | 'new' | 'none';
export const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All keywords' },
  { key: 'up', label: 'Moved up' },
  { key: 'down', label: 'Moved down' },
  { key: 'gone', label: 'Disappeared' },
  { key: 'page1', label: 'On page 1' },
  { key: 'new', label: 'New' },
  { key: 'none', label: 'Not in Google' },
];
export const isFilter = (v: unknown): v is Filter => FILTERS.some((f) => f.key === v);

const onPage1 = (r: UrlRow) => r.current != null && r.page === 'On 1st Page';

/** Does this row count for the filter? */
export function rowMatches(r: UrlRow, f: Filter): boolean {
  switch (f) {
    case 'all': return true;
    case 'page1': return onPage1(r);
    default: return r.move === f;
  }
}

const fold = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * The keywords to show: those with a row that fits the filter, with only those rows (Moved down
 * shows exactly the URLs that moved down), and that match the search in the keyword or a URL.
 */
export function visibleKeywords(list: readonly KeywordResult[], f: Filter, q: string): KeywordResult[] {
  const needle = fold(q);
  const out: KeywordResult[] = [];
  for (const k of list) {
    let rows = k.rows.filter((r) => rowMatches(r, f));
    if (!rows.length) continue;
    if (needle && !fold(k.keyword).includes(needle)) {
      rows = rows.filter((r) => r.url && fold(safeDecode(r.url)).includes(needle));
      if (!rows.length) continue;
    }
    out.push({ ...k, rows });
  }
  return out;
}

/** How many keywords each filter would show (the chips say it). */
export function filterCounts(list: readonly KeywordResult[]): Record<Filter, number> {
  const c = Object.fromEntries(FILTERS.map((f) => [f.key, 0])) as Record<Filter, number>;
  for (const k of list) for (const f of FILTERS) if (k.rows.some((r) => rowMatches(r, f.key))) c[f.key] += 1;
  return c;
}

export function safeDecode(url: string): string {
  try { return decodeURI(url); } catch { return url; }
}

/** The path of a URL, readable ("/th/คอนโด/"); the whole URL if it is not one. */
export function pathOf(url: string): string {
  const m = /^https?:\/\/[^/]+(\/.*)?$/i.exec(url);
  if (!m) return url;
  return safeDecode(m[1] || '/');
}

// ── the PDF ──────────────────────────────────────────────────────────────────────────────────────

/** URL rows that fit on one A4 landscape page under the template's two header rows. */
export const PDF_ROWS_PER_PAGE = 22;

/**
 * The sheet's keywords cut into pages. A keyword's rows stay on one page (as Number and Keyword span
 * them), unless one keyword alone has more rows than a page holds.
 */
export function pdfPages(blocks: readonly SheetBlock[], perPage = PDF_ROWS_PER_PAGE): SheetBlock[][] {
  const pages: SheetBlock[][] = [];
  let page: SheetBlock[] = [];
  let used = 0;
  const flush = () => { if (page.length) pages.push(page); page = []; used = 0; };
  for (const b of blocks) {
    if (b.rows.length > perPage) {
      flush();
      for (let i = 0; i < b.rows.length; i += perPage) pages.push([{ ...b, rows: b.rows.slice(i, i + perPage) }]);
      continue;
    }
    if (used + b.rows.length > perPage) flush();
    page.push(b);
    used += b.rows.length;
  }
  flush();
  return pages;
}

/** The template's fills, for the PDF's cells. */
export const TONE_BG: Record<Tone, string> = { yellow: '#FFFF00', orange: '#F8CBAD', red: '#FF0000', muted: '#F2F2F2' };
export const HEAD_BG = { plain: '#595959', green: '#548235', amber: '#FFC000' } as const;
