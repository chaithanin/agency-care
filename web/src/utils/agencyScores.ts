/**
 * Agencies → Scores (owner, 2026-12-10): what the page reads from `GET /agency-scores/overview` and
 * the rules it lays over the answer - the period in the address, the ranking orders, the search, and
 * the score worked out line by line.
 *
 * Kept out of the page so the API suite can run it (its jest reads `.ts`, not `.tsx`). Nothing here
 * scores anything: every point is the server's (api/src/agency-scores/agency-score.rules.ts); the
 * score sheet only writes out the sum the server did, with the figures and targets it sent.
 */
import { textMatches, type SearchValue } from './textMatch';

export type Grade = 'A' | 'B' | 'C' | 'D';
export const GRADES: readonly Grade[] = ['A', 'B', 'C', 'D'];
export type ScorePart = 'visits' | 'calls' | 'customers' | 'units' | 'growth' | 'risk';
export type ActivityPart = 'visits' | 'calls' | 'customers' | 'units';
export type ActivityTag = 'visit' | 'call' | 'message' | 'plan' | 'brought_customer' | 'sold' | 'visited_us';
export type ContactKind = 'visit' | 'call_text' | 'phone_call' | 'visited_us' | 'customer' | 'sale';

/** A person as the server names them: by the ids their records hold, for their face. */
export interface Person { employeeId?: string | null; userId?: string | null; name: string }

export interface Activity { visits: number; calls: number; customers: number; units: number }

export interface AgencyScore {
  parts: Record<ScorePart, number | null>;
  total: number;
  grade: Grade;
  growth: { previous: number | null; current: number; change: number | null; status: 'new' | 'up' | 'steady' | 'down' | 'none' | 'not_measured'; points: number | null };
  risk: { level: number; label: 'Low' | 'Medium' | 'High'; reasons: { key: string; points: number; text: string }[] };
}

/** One agency on the three tabs. */
export interface ScoreRow {
  id: string; code: string; name: string; active: boolean;
  level: string | null; tier: string | null; agencyType: string | null; nationality: string;
  province: string; zone: string; agencyManager: string; numSalesAgents: number | null;
  paidAds: boolean; sellsOurProjects: boolean; advertisesOurProjects: boolean;
  profileProjects: string[]; profileTags: string;
  isFocus: boolean;
  sellers: Person[];
  figures: {
    units: number; dealsWon: number; salesValue: number; rentalValue: number; projects: string[];
    lastSale: { date: string; basis: string; project: string | null; unit: string | null } | null;
    visits: number; lastVisit: string | null; calls: number; callText: number; phoneCalls: number; texts: number; openPlans: number;
    visitedUs: number; customers: number;
  };
  previous: Activity | null;
  lastContact: { date: string; kind: ContactKind } | null;
  daysSinceContact: number | null;
  unitsUpToEnd: number;
  tags: ActivityTag[];
  score: AgencyScore;
  commission: { commission: number; bonus: number };
  lastReport: { summary: string; date: string | null; by: Person | null } | null;
}

export interface FindingItem { agencyId: string; name: string; code: string; detail: string }
export interface Finding { key: string; title: string; tone: 'warning' | 'info' | 'success'; rule: string; total: number; items: FindingItem[] }

export interface SellerPerformance {
  employeeId: string; userId: string | null; name: string;
  agencies: number; agencyIds: string[];
  visits: number; calls: number; customers: number; units: number; salesValue: number;
  avgScore: number; grades: Record<Grade, number>; quiet: number;
}

export interface Overview {
  period: { label: string; kind: 'years' | 'range' } | null;
  previousPeriod: { label: string } | null;
  asOf: string;
  periodDays: number;
  periodMonths: number;
  periodTargets: Record<ActivityPart, number>;
  years: number[];
  undatedWonLeftOut: number;
  totals: {
    agencies: number; withActivity: number; units: number; salesValue: number; customers: number; visits: number; calls: number;
    visitedUs: number; grades: Record<Grade, number>;
  };
  agencies: ScoreRow[];
  sellers: SellerPerformance[];
  unassignedAgencies: number;
  findings: Finding[];
  explained: {
    weights: Record<ScorePart, number>; targets: Record<ActivityPart, number>; grades: { grade: Grade; min: number }[];
    risk: Record<string, number>; lines: string[];
  };
  tagLabels: Record<ActivityTag, string>;
  basis: Record<string, string>;
}

// ── The period, in the address ──────────────────────────────────────────────

/** All years, some whole years, or a From–To range of days. */
export type PeriodChoice = { kind: 'all' } | { kind: 'years'; years: number[] } | { kind: 'range'; from: string; to: string };

/** The page's own keys, so the other Agencies tabs' filters never read them. */
export const PERIOD_PARAMS = { all: 'scoreAll', years: 'scoreYears', from: 'scoreFrom', to: 'scoreTo' } as const;

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const isYear = (y: number) => Number.isInteger(y) && y >= 2000 && y <= 2100;

/** A From–To the server will take: two real days, From not after To. */
export const rangeIsValid = (from: string, to: string) =>
  YMD.test(from) && YMD.test(to) && !Number.isNaN(Date.parse(from)) && !Number.isNaN(Date.parse(to)) && from <= to;

/** The period the address asks for; this year when it asks for none (or for one it cannot read). */
export function periodFromSearch(get: (key: string) => string | null, thisYear: number): PeriodChoice {
  if (get(PERIOD_PARAMS.all) === '1') return { kind: 'all' };
  const from = get(PERIOD_PARAMS.from) ?? '';
  const to = get(PERIOD_PARAMS.to) ?? '';
  if (from || to) return { kind: 'range', from, to };
  const years = (get(PERIOD_PARAMS.years) ?? '').split(',').map((s) => Number(s.trim())).filter(isYear);
  return { kind: 'years', years: years.length ? [...new Set(years)].sort((a, b) => a - b) : [thisYear] };
}

/** The address with this period in it, everything else kept. */
export function periodSearch(p: PeriodChoice, base: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(base);
  for (const k of Object.values(PERIOD_PARAMS)) next.delete(k);
  if (p.kind === 'all') next.set(PERIOD_PARAMS.all, '1');
  else if (p.kind === 'years') next.set(PERIOD_PARAMS.years, p.years.join(','));
  else { next.set(PERIOD_PARAMS.from, p.from); next.set(PERIOD_PARAMS.to, p.to); }
  return next;
}

/** The query `GET /agency-scores/overview` and `/records` read; none for all years. */
export function periodParams(p: PeriodChoice): Record<string, string> {
  if (p.kind === 'all') return {};
  if (p.kind === 'years') return { years: p.years.join(',') };
  return { from: p.from, to: p.to };
}

/** Picking a year adds it, picking it again takes it away - but one year always stays. */
export function toggleYear(years: readonly number[], y: number): number[] {
  if (years.includes(y)) return years.length > 1 ? years.filter((x) => x !== y) : [...years];
  return [...years, y].sort((a, b) => a - b);
}

// ── The records behind a number ─────────────────────────────────────────────

export const RECORD_KINDS = ['visits', 'calls', 'customers', 'units', 'visitedUs'] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

export const RECORD_LABELS: Record<RecordKind, string> = {
  visits: 'Visits we made',
  calls: 'Calls and texts',
  customers: 'Customers brought',
  units: 'Units sold',
  visitedUs: 'They visited us',
};

export interface RecordRow {
  id: string;
  source: 'plan' | 'phone_call' | 'customer' | 'deal' | 'office_visit' | 'appointment';
  date: string | null;
  time: string | null;
  type: string;
  who: Person[];
  title: string;
  detail: string | null;
  outcome: string | null;
  units?: number;
  /** What a sale adds to the sales value. */
  value?: number;
  /** The customer and the deal the record is about: what its history is read by (utils/recordHistory). */
  customerId?: string | null;
  dealId?: string | null;
  /** Named when the records of every agency are listed together. */
  agency?: { id: string; name: string };
}

export interface RecordsAnswer {
  /** Null: the records of every agency. */
  agencyId: string | null;
  kind: RecordKind;
  period: { label: string } | null;
  truncated: boolean;
  rows: RecordRow[];
  basis: Record<string, string>;
}

/**
 * Where a record opens, to be updated or commented on. A phone call has no page of its own: it opens
 * its customer, else the activities of its agency (the row's own, or the one whose list this is).
 */
export function recordLink(r: Pick<RecordRow, 'source' | 'id' | 'customerId' | 'agency'>, agencyId?: string | null): string | null {
  const id = encodeURIComponent(r.id);
  switch (r.source) {
    case 'plan': return `/visits/${id}`;
    case 'customer': return `/customers/${id}`;
    case 'deal': return `/deals?open=${id}`;
    case 'office_visit': return `/office-visits?open=${id}`;
    case 'appointment': return `/appointments?appointment=${id}`;
    case 'phone_call': {
      if (r.customerId) return `/customers/${encodeURIComponent(r.customerId)}`;
      const agency = r.agency?.id ?? agencyId;
      return agency ? `/agencies/${encodeURIComponent(agency)}?tab=Activity` : null;
    }
    default: return null;
  }
}

// ── Ranking, search, filters ────────────────────────────────────────────────

/** What a list can be ranked by: highest first. */
export type Measure = 'units' | 'salesValue' | 'customers' | 'visits' | 'calls' | 'visitedUs' | 'score';

export const MEASURE_LABELS: Record<Measure, string> = {
  units: 'Units sold',
  salesValue: 'Sales value',
  customers: 'Customers brought',
  visits: 'Visits we made',
  calls: 'Calls and texts',
  visitedUs: 'They visited us',
  score: 'Score',
};

export function measureOf(r: ScoreRow, m: Measure): number {
  if (m === 'score') return r.score.total;
  return r.figures[m] ?? 0;
}

/**
 * Highest `first`, then each tie-breaker in turn, then by name: a ranking never reshuffles between
 * two loads of the same figures.
 */
export function rankBy(rows: readonly ScoreRow[], first: Measure, then: readonly Measure[] = []): ScoreRow[] {
  const order = [first, ...then.filter((m) => m !== first)];
  return [...rows].sort((a, b) => {
    for (const m of order) {
      const d = measureOf(b, m) - measureOf(a, m);
      if (d) return d;
    }
    return a.name.localeCompare(b.name);
  });
}

/** Each tab's order (owner, 2026-12-10), and what breaks a tie in it. */
export const TAB_ORDER = {
  /** Agency Report: "top performers first" - units they sold for us. */
  report: { first: 'units' as Measure, then: ['salesValue', 'customers', 'score'] as Measure[] },
  /** Score Ranking: "the most visited agencies first". */
  ranking: { first: 'visits' as Measure, then: ['customers', 'calls', 'score'] as Measure[] },
  /** Score List: the score. */
  list: { first: 'score' as Measure, then: ['units', 'customers', 'visits'] as Measure[] },
};

/** "Top performers" by category, for the Agency Report (owner: "by agents or sales"). */
export const REPORT_TOP_BY: readonly Measure[] = ['units', 'salesValue', 'customers', 'visits', 'calls', 'score'];
export const RANKING_BY: readonly Measure[] = ['visits', 'customers', 'calls', 'visitedUs', 'score'];

export const agencyTypeLabel = (t: string | null | undefined) =>
  t === 'company' ? 'Company' : t === 'freelance' ? 'Freelance agent' : t ? t : '';

/** What the search box reads on a row: the agency, its people, its projects, its tags and its last report. */
export function searchValues(r: ScoreRow, tagLabels: Partial<Record<ActivityTag, string>> = {}): SearchValue[] {
  return [
    r.name, r.code, r.nationality, r.province, r.zone, r.agencyManager, r.level, r.tier, agencyTypeLabel(r.agencyType),
    r.profileTags, ...r.profileProjects, ...r.figures.projects,
    ...r.sellers.map((s) => s.name), r.sellers.length ? '' : 'no seller',
    ...r.tags.map((t) => tagLabels[t] ?? t),
    r.lastReport?.summary, r.lastReport?.by?.name,
    `grade ${r.score.grade}`, `${r.score.risk.label.toLowerCase()} risk`,
    r.paidAds ? 'paid ads' : '', r.isFocus ? 'focus' : '', r.active ? '' : 'inactive',
  ];
}

export interface RowFilter {
  query: string;
  /** Every tag picked must be on the row. */
  tags?: readonly ActivityTag[];
  grades?: readonly Grade[];
  /** 'company' | 'freelance' | '' for every type. */
  agencyType?: string;
  /** Only agencies that did something in the period. */
  activeOnly?: boolean;
}

export const hasActivity = (r: ScoreRow) =>
  r.figures.visits + r.figures.calls + r.figures.customers + r.figures.units + r.figures.visitedUs > 0;

export function filterRows(rows: readonly ScoreRow[], f: RowFilter, tagLabels: Partial<Record<ActivityTag, string>> = {}): ScoreRow[] {
  return rows.filter((r) =>
    (!f.tags?.length || f.tags.every((t) => r.tags.includes(t)))
    && (!f.grades?.length || f.grades.includes(r.score.grade))
    && (!f.agencyType || r.agencyType === f.agencyType)
    && (!f.activeOnly || hasActivity(r))
    && textMatches(searchValues(r, tagLabels), f.query));
}

// ── The score, worked out line by line ─────────────────────────────────────

/** 1 → "1", 10.25 → "10.3", 1.97 → "1.97" for a target. */
export const fmtNum = (n: number, decimals = 1) => {
  const f = 10 ** decimals;
  return String(Math.round(n * f) / f);
};

export interface SheetLine {
  part: ScorePart;
  label: string;
  /** The figure the part was scored from, as the page shows it. */
  figure: string;
  /** The sum, written out. */
  working: string;
  points: number | null;
  weight: number;
  /** The records behind the figure, when it has any. */
  kind?: RecordKind;
  count?: number;
}

export interface ScoreSheet {
  lines: SheetLine[];
  earned: number;
  outOf: number;
  total: number;
  grade: Grade;
  totalWorking: string;
  gradeWorking: string;
}

const PART_LABELS: Record<ScorePart, string> = {
  visits: 'Visits we made', calls: 'Calls and texts', customers: 'Customers brought', units: 'Units sold', growth: 'Growth', risk: 'Low risk',
};
export const partLabel = (p: ScorePart) => PART_LABELS[p];

/**
 * The score of one agency as a sum a manager can do by hand: each activity's figure against the
 * period's target, growth against the period before, risk from its reasons, and the total. The
 * points are the server's own; this only writes them out next to what they came from.
 */
export function scoreSheet(r: ScoreRow, o: Pick<Overview, 'periodTargets' | 'explained'>): ScoreSheet {
  const w = o.explained.weights;
  const activity = (part: ActivityPart, kind: RecordKind): SheetLine => {
    const count = r.figures[part];
    const target = o.periodTargets[part];
    const capped = count >= target;
    return {
      part, label: PART_LABELS[part], kind, count,
      figure: `${count.toLocaleString('en-US')} of a target of ${fmtNum(target, 2)}`,
      working: capped
        ? `${count} reaches the target: all ${w[part]}`
        : `${w[part]} × ${count} ÷ ${fmtNum(target, 2)} = ${fmtNum((w[part] * count) / target)}`,
      points: r.score.parts[part],
      weight: w[part],
    };
  };
  const g = r.score.growth;
  const growth: SheetLine = {
    part: 'growth', label: PART_LABELS.growth, weight: w.growth, points: r.score.parts.growth,
    figure: g.status === 'not_measured' ? 'No period before to compare with'
      : `${g.previous ?? 0} → ${g.current}${g.change !== null ? ` (${g.change >= 0 ? '+' : ''}${Math.round(g.change * 100)}%)` : ''}`,
    working: g.status === 'not_measured' ? 'Left out; the other parts are scaled to 100'
      : g.status === 'new' ? `Nothing before, something now: all ${w.growth}`
        : g.status === 'none' ? 'Nothing in either period: 0'
          : `${w.growth} × (0.5 ${(g.change ?? 0) >= 0 ? '+' : '−'} ${fmtNum(Math.abs(g.change ?? 0), 2)}), between 0 and ${w.growth} = ${fmtNum(r.score.parts.growth ?? 0)}`,
  };
  const k = r.score.risk;
  const risk: SheetLine = {
    part: 'risk', label: PART_LABELS.risk, weight: w.risk, points: r.score.parts.risk,
    figure: k.reasons.length ? `${k.label} risk ${k.level}: ${k.reasons.map((x) => `${x.text} (+${x.points})`).join('; ')}` : `${k.label} risk 0: nothing raised it`,
    working: `${w.risk} × (1 − ${k.level} ÷ 100) = ${fmtNum(r.score.parts.risk ?? 0)}`,
  };
  const lines = [
    activity('visits', 'visits'), activity('calls', 'calls'), activity('customers', 'customers'), activity('units', 'units'), growth, risk,
  ];
  const earned = Math.round(lines.reduce((n, l) => n + (l.points ?? 0), 0) * 10) / 10;
  const outOf = r.score.parts.growth === null ? 100 - w.growth : 100;
  const bands = o.explained.grades;
  return {
    lines, earned, outOf, total: r.score.total, grade: r.score.grade,
    totalWorking: outOf === 100
      ? `${fmtNum(earned)} of 100, rounded: ${r.score.total}`
      : `${fmtNum(earned)} of ${outOf}, × 100 ÷ ${outOf}, rounded: ${r.score.total}`,
    gradeWorking: `${bands.filter((b) => b.min > 0).map((b) => `${b.grade} ${b.min}+`).join(', ')}, D below ${bands[bands.length - 2]?.min ?? 25}: ${r.score.grade}`,
  };
}

/** "today", "3 days ago", "never". */
export function daysAgo(d: number | null): string {
  if (d === null) return 'never';
  if (d === 0) return 'today';
  return d === 1 ? 'yesterday' : `${d.toLocaleString('en-US')} days ago`;
}

export const CONTACT_WORDS: Record<ContactKind, string> = {
  visit: 'a visit', call_text: 'a call or text', phone_call: 'a phone call', visited_us: 'a visit to us', customer: 'a customer brought', sale: 'a sale',
};
