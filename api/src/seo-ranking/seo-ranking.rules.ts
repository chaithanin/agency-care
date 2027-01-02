/**
 * SEO keyword ranking report (owner, 2026-12-31). Pure rules: the service reads and writes, these decide.
 *
 * The owner's template is the weekly sheet the SEO team made by hand ("Keywords Ranking 072 ...
 * GlobalTopGroup Google Search", 15-21 Oct 2026): for each keyword, one row per ranking URL, the
 * previous 7 days' average position against the last 7 days', the difference, impressions, clicks,
 * CTR, which Google page it is on and the URL. The owner's choices (31 Dec 2026):
 *  - data from the Google Search Console API (searchanalytics.query, dimensions query + page),
 *    the two 7-day windows compared, signed in as the Cloud Run service's own account;
 *  - weekly, in the system, with PDF and Excel in the template's layout; nothing is sent anywhere;
 *  - the 72 keywords of the file to start with; the SEO people add and remove them in the system.
 *
 * Read off the template, and kept:
 *  - Diff = current position - previous position. A negative Diff moved UP (14 -> 2.9 is -11.1).
 *  - The page is the band of ten the position falls in, by its whole part: 10.5 and 10.3 are still
 *    "On 1st Page", 11.3 is the 2nd, 20 the 2nd, 50 the 5th.
 *  - Yellow marks a change. The page cell is yellow for a URL that moved up or is new, orange for
 *    one that moved down, red for one that disappeared.
 * Not kept: the hand-made sheet shows `#VALUE!` and `N/A` where Google had nothing. This one says
 * "Not in Google this week", "New" or a dash, and never an error value.
 *
 * Every day here is a Bangkok day: the team works in Pattaya.
 */

/** The site the report is about. One site today; every row carries it so a second can be added. */
export const SITE = 'globaltopgroup.com';

/**
 * Search Console's data is about two days behind, so a week is only reported once its last day is
 * at least this many days back. Weeks run Monday to Sunday: Sunday's figures are asked for from
 * Wednesday on.
 */
export const LAG_DAYS = 3;

/**
 * The 34 Thai keywords of the owner's file, one per line, as written there (spaces and all). Data, not
 * the system's words: Google search queries, seeded once. One literal, so the Thai-literal guard
 * (test/i18n/no-thai-literals.spec.ts) keeps them in one entry.
 */
const THAI_KEYWORDS_FROM_FILE = `ที่พัก พัทยา
เที่ยวพัทยา
ลงทุน อสังหา
เช่าคอนโด
ที่พัก พัทยา ติด ทะเล
ที่พัก ติด ทะเล พัทยา
ที่พัก พัทยา ติด หาด
รีสอร์ท พัทยา ติด ทะเล
คอน โด พัทยา ติดทะเล
คอน โด พัทยา กลาง
คอนโด พัทยา เหนือ
คอน โด พัทยา ใต้
คอน โด พัทยา 1.5 ล้าน
ซื้อคอนโดพัทยา
อสังหา พัทยา
เที่ยวพัทยากลางคืน
เที่ยวพัทยาไปเช้าเย็นกลับ
เที่ยวพัทยาใต้
เที่ยวพัทยาเหนือ
เที่ยวพัทยา 1 วัน
ลงทุน อ สั ง หา
ลงทุน อ สั ง หา เริ่ม ยัง ไง
ลงทุน อสังหาริมทรัพย์
อสังหาริมทรัพย์มีอะไรบ้าง
ขายอสังหาทรัพย์
ซื้ออสังหาทรัพย์
อสังหาริมทรัพย์
คอนโด ให้เช่า
เช่าคอนโด พัทยา
คอนโดพัทยา
คอนโดพัทยาจอมเทียน
คอนโดพัทยาเหนือ
คอนโดพัทยากลาง
คอนโดพัทยาใต้`;

/** The 72 keywords of the owner's file, in its order: the 38 English ones, then the 34 Thai ones. */
export const KEYWORDS_FROM_FILE: readonly string[] = [
  'investment property thailand', 'condo sale pattaya', 'the best central pattaya', 'condo for rent in pattaya',
  'pattaya travel', 'thailand properties to rent', 'invest in thailand property', 'can foreigners buy property in thailand',
  'investment visa thailand', 'real estate investment thailand', 'buy property pattaya', 'buy pattaya property',
  'buy property in thailand', 'how much is rent in pattaya', 'property management pattaya', 'rental property thailand',
  'homes for sale in thailand pattaya', 'cost of living in pattaya', 'is pattaya worth visiting', 'condo in pattaya thailand for sale',
  'living in pattaya', 'condo pattaya buy', 'pattaya property', 'pattaya tourist places',
  'how to get to pattaya from bangkok', 'is pattaya dangerous', 'is pattaya cheaper than bangkok', 'is pattaya expensive',
  'is pattaya safe', 'central pattaya beach', 'central pattaya road', 'what is pattaya known for',
  'the best condo pattaya', 'rental contract thailand', 'rental agreement thailand', 'condo pattaya rent',
  'condo pattaya', 'pattaya family',
  ...THAI_KEYWORDS_FROM_FILE.split('\n'),
];

// ── keywords ─────────────────────────────────────────────────────────────────────────────────────

export const KEYWORD_MAX = 120;

/**
 * A keyword as Search Console stores a search: lower case, one space between words, no ends.
 * Thai has no case, and its spaces are kept: "ลงทุน อ สั ง หา" is what people typed.
 */
export function normalizeKeyword(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** A keyword to add, or why not. */
export function cleanKeyword(raw: unknown, existing: readonly string[]): { value: string | null; problem: string | null } {
  const k = normalizeKeyword(raw);
  if (!k) return { value: null, problem: 'Type a keyword' };
  if (k.length > KEYWORD_MAX) return { value: null, problem: `A keyword can be at most ${KEYWORD_MAX} characters` };
  if (existing.includes(k)) return { value: null, problem: 'That keyword is already in the list' };
  return { value: k, problem: null };
}

// ── the two weeks ────────────────────────────────────────────────────────────────────────────────

export interface Span { from: string; to: string }
export interface Windows { current: Span; previous: Span }

const DAY_MS = 86_400_000;
const BKK_OFFSET_MS = 7 * 3_600_000;
const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** Today in Bangkok, as YYYY-MM-DD. */
export const bangkokToday = (now: number) => new Date(now + BKK_OFFSET_MS).toISOString().slice(0, 10);

/**
 * The week to report on a given Bangkok day: the latest Monday-to-Sunday week whose Sunday is at
 * least LAG_DAYS back, and the seven days before it ("Initial Ranking").
 * On Thursday 31 Dec 2026 that is 21-27 Dec against 14-20 Dec; the week ending Sunday 27 Dec became
 * due on Wednesday 30 Dec.
 */
export function windowsFor(today: string): Windows {
  if (!isDay(today)) throw new Error(`windowsFor: not a day: ${String(today)}`);
  const lastAllowed = addDays(today, -LAG_DAYS);
  const weekday = new Date(`${lastAllowed}T00:00:00Z`).getUTCDay(); // Sunday = 0
  const to = addDays(lastAllowed, -weekday);
  return windowsEnding(to);
}

/** The week ending on `to` (a Sunday, or any day for a re-run) and the seven days before it. */
export function windowsEnding(to: string): Windows {
  if (!isDay(to)) throw new Error(`windowsEnding: not a day: ${String(to)}`);
  const from = addDays(to, -6);
  const prevTo = addDays(from, -1);
  return { current: { from, to }, previous: { from: addDays(prevTo, -6), to: prevTo } };
}

/** Is this the last day of a week the report can be asked for (a Sunday at least LAG_DAYS back)? */
export function isReportableWeekEnd(day: unknown, today: string): day is string {
  return isDay(day) && new Date(`${day}T00:00:00Z`).getUTCDay() === 0 && day <= addDays(today, -LAG_DAYS);
}

/** 22/12/2026 - the template writes its days this way. */
export const dmy = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
export const spanLabel = (s: Span) => `${dmy(s.from)} to ${dmy(s.to)}`;

// ── one keyword's rows ───────────────────────────────────────────────────────────────────────────

/** What Search Console says for one search and one URL over one week. */
export interface GscRow { page: string; position: number; impressions: number; clicks: number }

export type Move = 'up' | 'down' | 'same' | 'new' | 'gone' | 'none';

/** One row of the report: one URL of one keyword. */
export interface UrlRow {
  url: string | null;
  /** Average position over the previous week; null when Google did not show the URL then. */
  initial: number | null;
  /** Average position over this week; null when Google did not show the URL this week. */
  current: number | null;
  /** current - initial, one decimal; null unless both weeks have a position. */
  diff: number | null;
  impressions: number;
  clicks: number;
  /** clicks / impressions as a percentage, one decimal; 0 with no impressions. */
  ctr: number;
  move: Move;
  page: string;
  /** The team's own note for the row, kept from an imported report (seo-ranking.import.ts). */
  note?: string;
}

export interface KeywordResult { number: number; keyword: string; rows: UrlRow[] }

export const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;
const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th'] as const;

/** Google's results page of an average position, as the template counts it (by the whole part). */
export function pageNumber(position: number): number {
  return Math.max(1, Math.ceil(Math.floor(position) / 10));
}

export const DISAPPEARED = 'Disappeared';
export const UNCHANGED = 'Unchanged';
export const BEYOND = 'Beyond 5th Page';

export function pageLabel(position: number): string {
  const n = pageNumber(position);
  return n <= 5 ? `On ${ORDINAL[n - 1]} Page` : BEYOND;
}

export function ctrOf(clicks: number, impressions: number): number {
  return impressions > 0 ? round1((clicks / impressions) * 100) : 0;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * One keyword: a row for every URL Google showed for it in either week. A keyword Google showed in
 * neither week still gets one row, which says so ("Unchanged": it was not in Google, and still isn't).
 */
export function compareKeyword(number: number, keyword: string, previous: readonly GscRow[], current: readonly GscRow[]): KeywordResult {
  // a row without a usable position is not a ranking, whatever else it says
  const usable = (r: GscRow) => !!r && !!r.page && num(r.position) > 0;
  const prev = new Map(previous.filter(usable).map((r) => [r.page, r] as const));
  const cur = new Map(current.filter(usable).map((r) => [r.page, r] as const));
  const urls = [...new Set([...cur.keys(), ...prev.keys()])];
  const rows: UrlRow[] = urls.map((url) => {
    const p = prev.get(url);
    const c = cur.get(url);
    const initial = p ? round1(p.position) : null;
    const currentPos = c ? round1(c.position) : null;
    const impressions = c ? Math.max(0, Math.round(num(c.impressions))) : 0;
    const clicks = c ? Math.max(0, Math.round(num(c.clicks))) : 0;
    let diff: number | null = null;
    let move: Move;
    if (initial != null && currentPos != null) {
      diff = round1(currentPos - initial);
      move = diff < 0 ? 'up' : diff > 0 ? 'down' : 'same';
    } else if (currentPos != null) move = 'new';
    else move = 'gone';
    return {
      url, initial, current: currentPos, diff, impressions, clicks, ctr: ctrOf(clicks, impressions), move,
      page: currentPos != null ? pageLabel(currentPos) : DISAPPEARED,
    };
  });
  rows.sort((a, b) => (a.current ?? Infinity) - (b.current ?? Infinity)
    || (a.initial ?? Infinity) - (b.initial ?? Infinity)
    || String(a.url).localeCompare(String(b.url)));
  if (!rows.length) {
    rows.push({ url: null, initial: null, current: null, diff: null, impressions: 0, clicks: 0, ctr: 0, move: 'none', page: UNCHANGED });
  }
  return { number, keyword, rows };
}

// ── what the page counts and filters ─────────────────────────────────────────────────────────────

export interface Summary {
  keywords: number;
  /** keywords with at least one URL on Google's first page this week */
  onPage1: number;
  /** URL rows that moved up, moved down, are new, disappeared */
  up: number; down: number; new: number; gone: number;
  /** keywords Google showed in neither week */
  notInGoogle: number;
  impressions: number; clicks: number;
}

export function summarize(results: readonly KeywordResult[]): Summary {
  const s: Summary = { keywords: results.length, onPage1: 0, up: 0, down: 0, new: 0, gone: 0, notInGoogle: 0, impressions: 0, clicks: 0 };
  for (const k of results) {
    if (k.rows.some((r) => r.current != null && pageNumber(r.current) === 1)) s.onPage1 += 1;
    if (k.rows.every((r) => r.move === 'none')) s.notInGoogle += 1;
    for (const r of k.rows) {
      if (r.move === 'up') s.up += 1;
      else if (r.move === 'down') s.down += 1;
      else if (r.move === 'new') s.new += 1;
      else if (r.move === 'gone') s.gone += 1;
      s.impressions += r.impressions;
      s.clicks += r.clicks;
    }
  }
  return s;
}

// ── the sheet: one layout for the PDF and the Excel file ─────────────────────────────────────────

/** Cell colours, the template's own. */
export type Tone = 'yellow' | 'orange' | 'red' | 'muted';
export const TONE_FILL: Record<Tone, string> = { yellow: 'FFFF00', orange: 'F8CBAD', red: 'FF0000', muted: 'F2F2F2' };

export interface SheetCell { text: string; tone?: Tone; link?: string }
export interface SheetGroup { label: string; span: number; tone?: 'green' | 'amber' }
export interface SheetColumn { key: string; label: string; width: number; tone?: 'green' | 'amber' }
export interface SheetBlock { number: number; keyword: string; rows: SheetCell[][] }
export interface Sheet { title: string; subtitle: string; groups: SheetGroup[]; columns: SheetColumn[]; blocks: SheetBlock[] }

export const NOT_IN_GOOGLE = 'Not in Google';
export const NOT_IN_GOOGLE_THIS_WEEK = 'Not in Google this week';
export const NEW = 'New';
export const DASH = '—';
export const SOURCE_URL = 'https://search.google.com/search-console/';

/** A position the way the template writes it: 4.1, 6, 10.5. */
export const fmtPos = (n: number) => String(round1(n));

export function diffText(r: UrlRow): string {
  if (r.move === 'new') return NEW;
  if (r.diff == null) return DASH;
  return fmtPos(r.diff);
}

function diffTone(r: UrlRow): Tone | undefined {
  return r.move === 'up' || r.move === 'down' || r.move === 'new' ? 'yellow' : undefined;
}

function pageTone(r: UrlRow): Tone | undefined {
  if (r.move === 'up' || r.move === 'new') return 'yellow';
  if (r.move === 'down') return 'orange';
  if (r.move === 'gone') return 'red';
  if (r.move === 'none') return 'muted';
  return undefined;
}

/** The cells of one URL row, from "Initial Ranking" to "Note" (Number and Keyword span the block). */
export function rowCells(r: UrlRow): SheetCell[] {
  return [
    { text: r.initial != null ? fmtPos(r.initial) : NOT_IN_GOOGLE },
    { text: r.current != null ? fmtPos(r.current) : NOT_IN_GOOGLE_THIS_WEEK },
    { text: diffText(r), tone: diffTone(r) },
    { text: String(r.impressions) },
    { text: String(r.clicks) },
    { text: `${r.ctr}%` },
    { text: r.page, tone: pageTone(r) },
    r.url ? { text: r.url, link: r.url } : { text: '' },
    { text: r.note ?? '' },
  ];
}

/** The template's columns, left to right, with the two weeks' dates in the headers. */
export function sheetColumns(w: Windows): SheetColumn[] {
  return [
    { key: 'number', label: 'Number', width: 8 },
    { key: 'keyword', label: 'Keywords', width: 34 },
    { key: 'initial', label: `(${spanLabel(w.previous)}), Last Time Report Position (Last 07 Days Data)`, width: 16, tone: 'green' },
    { key: 'current', label: `(${spanLabel(w.current)}), Current Position, 07 Days`, width: 16, tone: 'amber' },
    { key: 'diff', label: 'Diff', width: 9, tone: 'amber' },
    { key: 'impressions', label: 'Impression', width: 11 },
    { key: 'clicks', label: 'Clicks', width: 8 },
    { key: 'ctr', label: 'CTR', width: 8 },
    { key: 'page', label: 'Page', width: 16 },
    { key: 'url', label: 'URLs', width: 56 },
    { key: 'note', label: SOURCE_URL, width: 22 },
  ];
}

export function sheetGroups(site = SITE): SheetGroup[] {
  const host = site.charAt(0).toUpperCase() + site.slice(1);
  return [
    { label: '', span: 1 },
    { label: host, span: 1 },
    { label: 'Initial Ranking', span: 1, tone: 'green' },
    { label: 'Current Ranking', span: 5 },
    { label: 'Ranking Comparison', span: 1 },
    { label: 'Target Page', span: 1 },
    { label: 'Note:', span: 1 },
  ];
}

/** Where an imported week's figures came from (owner, 2027-01-02: "Import a report"). */
export const IMPORTED_SOURCE = 'Imported from the SEO team\'s own report, not fetched from Google Search Console.';

export function toSheet(results: readonly KeywordResult[], w: Windows, site = SITE, imported = false): Sheet {
  const n = String(results.length).padStart(3, '0');
  return {
    title: `Keywords Ranking ${n}: ${site}, Google Search`,
    subtitle: `${spanLabel(w.current)} compared with ${spanLabel(w.previous)}. ${imported ? IMPORTED_SOURCE : 'Data from Google Search Console.'}`,
    groups: sheetGroups(site),
    columns: sheetColumns(w),
    blocks: results.map((k) => ({ number: k.number, keyword: k.keyword, rows: k.rows.map(rowCells) })),
  };
}

/** The download's name, e.g. Keywords_Ranking_072_globaltopgroup.com_22-12-2026_to_28-12-2026. */
export function fileBase(count: number, w: Windows, site = SITE): string {
  const d = (s: string) => dmy(s).replace(/\//g, '-');
  return `Keywords_Ranking_${String(count).padStart(3, '0')}_${site}_${d(w.current.from)}_to_${d(w.current.to)}`;
}
