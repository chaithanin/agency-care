/**
 * Agencies → Scores → Agency Report: the search (owner, 2026-12-15: "be able to search by category
 * filter, with running number per performance, smart report search options").
 *
 *  - categories to filter by (seller, project sold, area, type, tier, grade, activity), each choice
 *    with how many agencies it would show with everything else that is set;
 *  - a search box that also reads figures: `units>2`, `sales>=10m`, `days>30`, `grade a`, `top 10`;
 *  - ready-made searches;
 *  - each agency's place on every figure, counted among ALL the agencies of the period, so it does
 *    not change when the list is searched.
 *
 * Plain rules over the rows the page already holds - nothing is asked of the server, and nothing is
 * guessed: `readingOf` says in words what the list was narrowed by. Kept out of the page so the API
 * suite can run it (its jest reads `.ts`, not `.tsx`).
 */
import { textMatches } from './textMatch';
import {
  GRADES, MEASURE_LABELS, TAB_ORDER, agencyTypeLabel, filterRows, measureOf, rankBy,
  type ActivityTag, type Grade, type Measure, type ScoreRow,
} from './agencyScores';

type TagLabels = Partial<Record<ActivityTag, string>>;

// ── Categories ──────────────────────────────────────────────────────────────

export const CATEGORIES = ['seller', 'project', 'area', 'type', 'tier', 'grade', 'activity'] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  seller: 'Seller', project: 'Project sold', area: 'Area', type: 'Agency type', tier: 'Tier', grade: 'Grade', activity: 'Activity',
};

/** The choice for agencies with nothing recorded in a category. */
export const NONE = '__none__';
const NONE_LABELS: Partial<Record<Category, string>> = { seller: 'No seller', area: 'No area', type: 'No type', tier: 'No tier' };

const TIER_ORDER = ['platinum', 'gold', 'silver', 'bronze', 'new'];
const TYPE_ORDER = ['company', 'freelance'];
const ACTIVITY_ORDER: readonly ActivityTag[] = ['sold', 'brought_customer', 'visit', 'call', 'message', 'plan', 'visited_us'];

export interface Choice { value: string; label: string }
export interface CountedChoice extends Choice { count: number }
export type Picks = Partial<Record<Category, readonly string[]>>;

/** "Chonburi", " chonburi" and "CHONBURI" are one choice. */
const keyed = (label: string): Choice => ({ value: label.trim().toLowerCase(), label: label.trim() });
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What a row is, in one category; `NONE` when the category has a "nothing recorded" choice. */
export function choicesOf(r: ScoreRow, c: Category, tagLabels: TagLabels = {}): Choice[] {
  const orNone = (xs: Choice[]): Choice[] => (xs.length ? xs : [{ value: NONE, label: NONE_LABELS[c] ?? 'None' }]);
  const one = (s: string | null | undefined) => (s?.trim() ? [keyed(s)] : []);
  switch (c) {
    case 'seller': return orNone(r.sellers.map((s) => ({ value: s.employeeId ?? s.userId ?? s.name, label: s.name })));
    // the projects in the Projects column: sold in the period, not the ones on the agency's profile
    case 'project': return r.figures.projects.flatMap(one);
    // the same one the row shows under the agency's name
    case 'area': return orNone(one(r.province || r.zone));
    case 'type': return orNone(one(r.agencyType).map((x) => ({ ...x, label: agencyTypeLabel(x.value) })));
    case 'tier': return orNone(one(r.tier).map((x) => ({ ...x, label: capital(x.value) })));
    case 'grade': return [{ value: r.score.grade, label: `Grade ${r.score.grade}` }];
    case 'activity': return r.tags.map((t) => ({ value: t, label: tagLabels[t] ?? t }));
  }
}

/**
 * Any of the choices picked in a category will do - "Taisa or Harry" - except Activity, where every
 * one picked must be there ("sold and visited"), as on the Score List.
 */
function passes(values: readonly string[], c: Category, picked: readonly string[] | undefined): boolean {
  if (!picked?.length) return true;
  return c === 'activity' ? picked.every((v) => values.includes(v)) : picked.some((v) => values.includes(v));
}

// ── Ready-made searches ─────────────────────────────────────────────────────

export const QUICK_KEYS = ['sold', 'customersNoSale', 'contactedNoCustomer', 'quiet', 'falling', 'highRisk', 'focus'] as const;
export type QuickKey = (typeof QUICK_KEYS)[number];

export const QUICK: Record<QuickKey, { label: string; hint: string; is: (r: ScoreRow) => boolean }> = {
  sold: { label: 'Sold', hint: 'Sold at least one unit in the period', is: (r) => r.figures.units > 0 },
  customersNoSale: {
    label: 'Customers, no sale', hint: 'Brought customers in the period but sold nothing',
    is: (r) => r.figures.customers > 0 && r.figures.units === 0,
  },
  contactedNoCustomer: {
    label: 'Contacted, no customer', hint: 'We visited, called or texted them in the period, and they brought no customer and sold nothing',
    is: (r) => r.figures.visits + r.figures.calls > 0 && r.figures.customers === 0 && r.figures.units === 0,
  },
  quiet: {
    label: 'No contact 30+ days', hint: 'No contact of any kind for 30 days or more, or never',
    is: (r) => r.daysSinceContact === null || r.daysSinceContact >= 30,
  },
  falling: { label: 'Falling', hint: 'Did less than in the period before', is: (r) => r.score.growth.status === 'down' },
  highRisk: { label: 'High risk', hint: 'The risk part of the score is High', is: (r) => r.score.risk.label === 'High' },
  focus: { label: 'Focus List', hint: 'Has the star', is: (r) => r.isFocus },
};

// ── What was typed ──────────────────────────────────────────────────────────

/** The figures a search can compare. */
export type Figure = Measure | 'commission' | 'risk' | 'days';
export type Op = '>' | '>=' | '<' | '<=' | '=';
export interface Condition { figure: Figure; op: Op; n: number }

export interface ReadQuery {
  /** The plain words left once the figures, grades and "top" are read out of it. */
  text: string;
  conditions: Condition[];
  grades: Grade[];
  /** "top 10": the first ten of what the search finds, in the ranking on screen. */
  top: number | null;
  /** What was read, as it was typed: the query without its plain words. */
  read: string;
}

const FIGURE_WORDS: Record<string, Figure> = {
  unit: 'units', units: 'units', sold: 'units',
  sales: 'salesValue', value: 'salesValue', 'sales value': 'salesValue',
  customer: 'customers', customers: 'customers', call: 'calls', calls: 'calls', visit: 'visits', visits: 'visits',
  visited: 'visitedUs', 'visited us': 'visitedUs',
  commission: 'commission', score: 'score', risk: 'risk', days: 'days',
};
const FIGURE_LABELS: Record<Figure, string> = {
  ...MEASURE_LABELS, commission: 'Commission and bonus', risk: 'Risk', days: 'Days since the last contact',
};
const OP_OF: Record<string, Op> = { '>': '>', '<': '<', '=': '=', '>=': '>=', '=>': '>=', '≥': '>=', '<=': '<=', '=<': '<=', '≤': '<=' };
const OP_WORDS: Record<Op, string> = { '>': 'more than', '>=': 'at least', '<': 'less than', '<=': 'at most', '=': 'exactly' };
const TIMES: Record<string, number> = { k: 1e3, m: 1e6, mb: 1e6 };

// The longer names first, or "sales value>1m" would be read as "sales" and a stray word.
const NAMES = Object.keys(FIGURE_WORDS).sort((a, b) => b.length - a.length).join('|').replace(/ /g, '\\s+');
const CONDITION = new RegExp(`\\b(${NAMES})\\s*(>=|=>|<=|=<|>|<|=|≥|≤)\\s*฿?\\s*(?:(\\d[\\d,]*(?:\\.\\d*)?)\\s*(k|mb|m)?(?!\\w))?`, 'gi');
const GRADE_WORDS = /\bgrade\s*[:=]?\s*([a-d](?:\s*[,/]\s*[a-d])*)(?!\w)/gi;
const TOP_WORDS = /\btop\s+(\d{1,4})(?!\w)/gi;

/**
 * Reads figures out of what was typed. A comparison still being typed ("units>") is set aside, not
 * searched for as a word, so the list does not go empty between two keystrokes.
 */
export function readQuery(query: string): ReadQuery {
  const conditions: Condition[] = [];
  const grades = new Set<Grade>();
  const read: string[] = [];
  let top: number | null = null;
  const keep = (m: string) => { read.push(m.trim()); return ' '; };

  const text = query
    .replace(CONDITION, (m, name: string, op: string, n?: string, times?: string) => {
      if (n) {
        conditions.push({
          figure: FIGURE_WORDS[name.toLowerCase().replace(/\s+/g, ' ')],
          op: OP_OF[op],
          n: Number(n.replace(/,/g, '')) * (times ? TIMES[times.toLowerCase()] : 1),
        });
      }
      return keep(m);
    })
    .replace(GRADE_WORDS, (m, list: string) => {
      list.split(/[,/]/).forEach((g) => grades.add(g.trim().toUpperCase() as Grade));
      return keep(m);
    })
    .replace(TOP_WORDS, (m, n: string) => { top = Number(n) || null; return keep(m); });

  // "units>2 and calls>5": once something was read, the joining word is not a word to look for
  const words = read.length ? text.replace(/(^|\s)(and|with|&|,)(?=\s|$)/gi, ' ') : text;
  return { text: words.trim().replace(/\s+/g, ' '), conditions, grades: GRADES.filter((g) => grades.has(g)), top, read: read.join(' ') };
}

function figureOf(r: ScoreRow, f: Figure): number {
  if (f === 'commission') return r.commission.commission + r.commission.bonus;
  if (f === 'risk') return r.score.risk.level;
  // never contacted is longer ago than any number of days
  if (f === 'days') return r.daysSinceContact ?? Infinity;
  return measureOf(r, f);
}

export function meets(r: ScoreRow, c: Condition): boolean {
  const v = figureOf(r, c.figure);
  switch (c.op) {
    case '>': return v > c.n;
    case '>=': return v >= c.n;
    case '<': return v < c.n;
    case '<=': return v <= c.n;
    case '=': return v === c.n;
  }
}

// ── The list ────────────────────────────────────────────────────────────────

export interface ReportFilter {
  query: string;
  picks: Picks;
  quick: readonly QuickKey[];
  /** Only agencies that did something in the period. */
  activeOnly: boolean;
}

export const NO_FILTER: ReportFilter = { query: '', picks: {}, quick: [], activeOnly: false };

export const isFiltered = (f: ReportFilter) =>
  !!f.query.trim() || f.activeOnly || f.quick.length > 0 || CATEGORIES.some((c) => !!f.picks[c]?.length);

/** Everything but the categories: the words, the figures, the ready-made searches, the switch. */
function searched(rows: readonly ScoreRow[], f: ReportFilter, tagLabels: TagLabels): ScoreRow[] {
  const q = readQuery(f.query);
  return filterRows(rows, { query: q.text, grades: q.grades, activeOnly: f.activeOnly }, tagLabels)
    .filter((r) => q.conditions.every((c) => meets(r, c)) && f.quick.every((k) => QUICK[k].is(r)));
}

const valuesOf = (r: ScoreRow, c: Category) => choicesOf(r, c).map((x) => x.value);

/** The agencies found, highest first by `by`, cut to "top N" when one was typed. */
export function reportRows(rows: readonly ScoreRow[], f: ReportFilter, by: Measure, tagLabels: TagLabels = {}): ScoreRow[] {
  const found = searched(rows, f, tagLabels).filter((r) => CATEGORIES.every((c) => passes(valuesOf(r, c), c, f.picks[c])));
  const ranked = rankBy(found, by, TAB_ORDER.report.then);
  const { top } = readQuery(f.query);
  return top ? ranked.slice(0, top) : ranked;
}

/**
 * Every choice the period's agencies offer, with how many would show if it were picked as well:
 * counted with all the other filters on, so a person sees a dead end before walking into it.
 */
export function categoryChoices(rows: readonly ScoreRow[], f: ReportFilter, tagLabels: TagLabels = {}): Record<Category, CountedChoice[]> {
  const base = new Set(searched(rows, f, tagLabels).map((r) => r.id));
  const found = Object.fromEntries(CATEGORIES.map((c) => [c, new Map<string, CountedChoice>()])) as Record<Category, Map<string, CountedChoice>>;
  for (const r of rows) {
    const mine = CATEGORIES.map((c) => choicesOf(r, c, tagLabels));
    const ok = CATEGORIES.map((c, i) => passes(mine[i].map((x) => x.value), c, f.picks[c]));
    CATEGORIES.forEach((c, i) => {
      // a category of "any of these" counts without its own picks; Activity adds to the ones it has
      const counts = base.has(r.id) && ok.every((pass, j) => pass || (j === i && c !== 'activity'));
      for (const x of new Map(mine[i].map((y) => [y.value, y])).values()) {
        const seen = found[c].get(x.value) ?? { ...x, count: 0 };
        if (counts) seen.count++;
        found[c].set(x.value, seen);
      }
    });
  }
  const order = (c: Category, v: string): number => {
    if (v === NONE) return 1e6;
    const fixed: readonly string[] | null = c === 'tier' ? TIER_ORDER : c === 'type' ? TYPE_ORDER : c === 'grade' ? GRADES : c === 'activity' ? ACTIVITY_ORDER : null;
    if (!fixed) return 0;
    const at = fixed.indexOf(v);
    return at < 0 ? fixed.length : at;
  };
  return Object.fromEntries(CATEGORIES.map((c) => [
    c, [...found[c].values()].sort((a, b) => order(c, a.value) - order(c, b.value) || a.label.localeCompare(b.label)),
  ])) as Record<Category, CountedChoice[]>;
}

/** How many agencies each ready-made search would leave, with everything already set. */
export function quickCounts(rows: readonly ScoreRow[], f: ReportFilter, tagLabels: TagLabels = {}): Record<QuickKey, number> {
  const shown = searched(rows, f, tagLabels).filter((r) => CATEGORIES.every((c) => passes(valuesOf(r, c), c, f.picks[c])));
  return Object.fromEntries(QUICK_KEYS.map((k) => [k, shown.filter(QUICK[k].is).length])) as Record<QuickKey, number>;
}

// ── Places and totals ───────────────────────────────────────────────────────

/**
 * Each agency's place on every figure, 1 the highest, among all the rows given - so pass the whole
 * period's, not the ones found. The same order as the list (ties broken the same way), so on an
 * unsearched list the place is the running number. Nothing on a figure has no place on it.
 */
export function placesOf(rows: readonly ScoreRow[]): Record<Measure, Map<string, number>> {
  return Object.fromEntries((Object.keys(MEASURE_LABELS) as Measure[]).map((m) => [
    m, new Map(rankBy(rows.filter((r) => measureOf(r, m) > 0), m, TAB_ORDER.report.then).map((r, i) => [r.id, i + 1])),
  ])) as Record<Measure, Map<string, number>>;
}

export interface ReportTotals {
  agencies: number; units: number; salesValue: number; customers: number; calls: number; visits: number; visitedUs: number;
  grades: Record<Grade, number>;
}

export function totalsOf(rows: readonly ScoreRow[]): ReportTotals {
  const t: ReportTotals = { agencies: rows.length, units: 0, salesValue: 0, customers: 0, calls: 0, visits: 0, visitedUs: 0, grades: { A: 0, B: 0, C: 0, D: 0 } };
  for (const r of rows) {
    t.units += r.figures.units; t.salesValue += r.figures.salesValue; t.customers += r.figures.customers;
    t.calls += r.figures.calls; t.visits += r.figures.visits; t.visitedUs += r.figures.visitedUs;
    t.grades[r.score.grade]++;
  }
  return t;
}

// ── In words ────────────────────────────────────────────────────────────────

const amount = (c: Condition) =>
  (c.figure === 'salesValue' || c.figure === 'commission' ? `฿${c.n.toLocaleString('en-US')}` : c.n.toLocaleString('en-US'));

/** What the list is narrowed by, one phrase each: on the page, and in the title of what is exported. */
export function readingOf(f: ReportFilter, choices: Record<Category, readonly Choice[]>, by: Measure): string[] {
  const q = readQuery(f.query);
  const picked = CATEGORIES.filter((c) => f.picks[c]?.length).map((c) => {
    const names = (f.picks[c] ?? []).map((v) => choices[c].find((x) => x.value === v)?.label ?? v);
    return `${CATEGORY_LABELS[c]}: ${names.join(c === 'activity' ? ' and ' : ' or ')}`;
  });
  return [
    ...picked,
    ...f.quick.map((k) => QUICK[k].label),
    ...(f.activeOnly ? ['Did something'] : []),
    ...q.conditions.map((c) => `${FIGURE_LABELS[c.figure]} ${OP_WORDS[c.op]} ${amount(c)}`),
    ...(q.grades.length ? [`Grade ${q.grades.join(' or ')}`] : []),
    ...(q.text ? [`“${q.text}”`] : []),
    ...(q.top ? [`Top ${q.top} by ${MEASURE_LABELS[by].toLowerCase()}`] : []),
  ];
}

// ── Suggestions under the search box ────────────────────────────────────────

export interface Suggestion {
  key: string;
  group: string;
  label: string;
  /** How many agencies it would show; none for an example. */
  count?: number;
  /** A category choice to pick; none for an example. */
  pick?: { category: Category; value: string };
  /** What the search box holds afterwards. */
  query: string;
}

/** What the box can read, shown while it is empty: pressing one types it. */
export const EXAMPLES: readonly { query: string; label: string }[] = [
  { query: 'units>2', label: 'units>2 - sold more than 2 units' },
  { query: 'sales>=10m', label: 'sales>=10m - sales value of ฿10,000,000 or more' },
  { query: 'customers>5 units=0', label: 'customers>5 units=0 - many customers, no sale' },
  { query: 'days>30', label: 'days>30 - no contact for more than 30 days' },
  { query: 'grade A', label: 'grade A - or grade A,B' },
  { query: 'top 10', label: 'top 10 - the first ten of what is found' },
];
const PER_GROUP = 5;

/**
 * The categories that match what is being typed. Picking one sets that filter and takes the words
 * that found it out of the box; figures typed beside them stay.
 */
export function suggestionsFor(query: string, choices: Record<Category, readonly CountedChoice[]>, picks: Picks): Suggestion[] {
  if (!query.trim()) return EXAMPLES.map((e) => ({ key: `example ${e.query}`, group: 'You can also type', ...e }));
  const q = readQuery(query);
  if (!q.text) return [];
  const matching = (words: string, rest: string): Suggestion[] => CATEGORIES.flatMap((c) =>
    choices[c]
      .filter((x) => x.count > 0 && !picks[c]?.includes(x.value) && textMatches([x.label], words))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, PER_GROUP)
      .map((x) => ({
        key: `${c} ${x.value}`, group: CATEGORY_LABELS[c], label: x.label, count: x.count,
        pick: { category: c, value: x.value }, query: [q.read, rest].filter(Boolean).join(' '),
      })));
  const all = matching(q.text, '');
  if (all.length) return all;
  // "bayside taisa": nothing is called both, so offer what the word being typed finds
  const words = q.text.split(' ');
  return words.length > 1 ? matching(words[words.length - 1], words.slice(0, -1).join(' ')) : [];
}
