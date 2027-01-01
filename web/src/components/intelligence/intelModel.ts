import type {
  AgencyChartKey, AgencyClass, Bar, Channel, ColumnKind, CustomerStatus, Figure, IntelFilters, OverviewAnswer, ReservationStatus, SaleStatus,
} from '../../api/intelligence';
import { formatDate, formatDateTime, formatMoney } from '../../utils/format';

/**
 * The Management Dashboard's own rules, kept out of the components so they read in one place:
 * what a click narrows the filters to, what each filter is called on a chip, and the colours.
 *
 * Types only from the contract (web/src/api/intelligence.ts), never a second copy of its lists.
 */

/** What is open: the records behind one figure, narrowed by what was clicked. Remembered with the page. */
export interface Drill {
  figure: Figure;
  key: string | null;
  /** The dialog's title until the answer brings its own. */
  title: string;
  /** Filters the click adds: a seller, a project, an agency, a month. They narrow, never widen. */
  narrow: IntelFilters;
  /**
   * `own`: the figure counts its own dates (calls this week, this month), so its From and To replace
   * the page's instead of narrowing them.
   */
  dates?: 'within' | 'own';
  /**
   * Opened from a chart box on Agency Report & Score: only the records that chart counts (a chart by
   * agency leaves out the ones with no agency, by project those with no project), so the list has
   * the box's number.
   */
  chart?: AgencyChartKey;
}

const later = (a?: string, b?: string) => (!a ? b : !b ? a : a > b ? a : b);
const earlier = (a?: string, b?: string) => (!a ? b : !b ? a : a < b ? a : b);

/**
 * The page's filters with a click's narrowing on top. Dates are the overlap of the two ranges, so a
 * month bar at the edge of the period opens only the days the bar counted.
 */
export function drillFilters(base: IntelFilters, narrow: IntelFilters, dates: 'within' | 'own' = 'within'): IntelFilters {
  const out: IntelFilters = { ...base };
  for (const [k, v] of Object.entries(narrow) as [keyof IntelFilters, string | undefined][]) {
    if (k === 'from' || k === 'to' || !v) continue;
    // words narrow the page's words; every other filter replaces the page's (a click is more particular)
    out[k] = k === 'q' ? [base.q, v].map((x) => (x ?? '').trim()).filter(Boolean).join(' ') : v;
  }
  if (dates === 'own' && narrow.from && narrow.to) { out.from = narrow.from; out.to = narrow.to; return out; }
  out.from = later(base.from, narrow.from);
  out.to = earlier(base.to, narrow.to);
  return out;
}

/** yyyy-mm → its first and last day. */
export function monthDays(ym: string): { from: string; to: string } {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}` };
}

/** What a time bar narrows to: a day (yyyy-mm-dd) or a month (yyyy-mm). */
export function periodNarrow(key: string): IntelFilters {
  if (/^\d{4}-\d{2}$/.test(key)) return monthDays(key);
  if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return { from: key, to: key };
  return {};
}

export const monthLabel = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
};

export const dayLabel = (ymd: string) => {
  const d = new Date(`${ymd}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};

/** A comma-separated filter as a list, and back. */
export const listOf = (v?: string) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : []);
export const joinList = (xs: readonly string[]) => xs.filter(Boolean).join(',');

export const SEES_LABEL: Record<OverviewAnswer['sees'], string> = {
  company: 'Whole company', team: 'Your team', self: 'Your own work',
};

/**
 * Activity types: the work kinds of the work ledger (api/src/work-ledger/work-ledger.rules.ts
 * WORK_KINDS), in the words a manager uses. The API reads the keys.
 */
export const ACTIVITY_KINDS: { key: string; label: string }[] = [
  { key: 'visit_agency', label: 'Agency Visits (we visited them)' },
  { key: 'agency_visits_us', label: 'Agency visited our office' },
  { key: 'call_agency', label: 'We called an agency' },
  { key: 'text_agency', label: 'We texted an agency' },
  { key: 'call_or_text', label: 'Call or text' },
  { key: 'agency_called_us', label: 'Agency called us' },
  { key: 'agency_texted_us', label: 'Agency texted us' },
  { key: 'have_customer', label: 'Brought a customer' },
  { key: 'old_customer', label: 'Old customer came back' },
  { key: 'orientation', label: 'Orientation' },
  { key: 'new_agency', label: 'New agency' },
  { key: 'holding', label: 'Holding' },
  { key: 'cancel_holding', label: 'Cancelled holding' },
  { key: 'sold', label: 'Sold (Mango)' },
  { key: 'cancelled_sale', label: 'Cancelled sale' },
];

/** The name of each filter, on its chip and in a report's heading. */
export const FILTER_LABEL: Record<keyof IntelFilters, string> = {
  from: 'From', to: 'To', agencyId: 'Agency', sellerId: 'Salesperson', teamId: 'Team', project: 'Project', building: 'Building',
  unit: 'Unit', customer: 'Customer', activity: 'Activity type', channel: 'Communication type', customerStatus: 'Customer status',
  reservationStatus: 'Reservation status', saleStatus: 'Sales status', q: 'Keyword',
};

type Choices = OverviewAnswer['choices'];
type Labels = {
  channel: Record<Channel, string>; customerStatus: Record<CustomerStatus, string>;
  reservationStatus: Record<ReservationStatus, string>; saleStatus: Record<SaleStatus, string>;
};

/**
 * A "By salesperson" bar of sales credited to nobody is keyed `unlinked:` and Mango's name, normalized
 * (api intelligence.rules.ts `unlinkedSellerOf`): it is a name, not a person, so it has no face and no
 * profile, and in words it reads as the name it is.
 */
export const UNLINKED_SELLER_PREFIX = 'unlinked:';
export const isUnlinkedSeller = (key: string | null | undefined) => !!key && key.startsWith(UNLINKED_SELLER_PREFIX);
export function unlinkedSellerText(key: string): string | null {
  if (!isUnlinkedSeller(key)) return null;
  const name = key.slice(UNLINKED_SELLER_PREFIX.length);
  if (!name || name === '-') return 'No seller in Mango';
  return `${name.replace(/(^|\s)\S/g, (c) => c.toUpperCase())} (not linked)`;
}

/** A filter's value in words: the agency's name for its id, the labels of a list. */
export function filterValueText(k: keyof IntelFilters, v: string, choices: Choices | null, labels: Labels): string {
  const words = (map: Record<string, string>) => listOf(v).map((x) => map[x] ?? x).join(', ');
  switch (k) {
    case 'agencyId': return choices?.agencies.find((a) => a.id === v)?.name ?? v;
    case 'sellerId': return choices?.sellers.find((s) => s.id === v)?.name ?? unlinkedSellerText(v) ?? v;
    case 'teamId': return choices?.teams.find((t) => t.id === v)?.name ?? v;
    case 'activity': return words(Object.fromEntries(ACTIVITY_KINDS.map((a) => [a.key, a.label])));
    case 'channel': return words(labels.channel);
    case 'customerStatus': return words(labels.customerStatus);
    case 'reservationStatus': return words(labels.reservationStatus);
    case 'saleStatus': return words(labels.saleStatus);
    default: return v;
  }
}

/** The filters in one line, for a report's heading: "Salesperson: Daniel · Project: Love It Wongamat". */
export function filtersLine(f: IntelFilters, choices: Choices | null, labels: Labels): string {
  return (Object.keys(FILTER_LABEL) as (keyof IntelFilters)[])
    .filter((k) => k !== 'from' && k !== 'to' && f[k])
    .map((k) => `${FILTER_LABEL[k]}: ${filterValueText(k, f[k]!, choices, labels)}`)
    .join(' · ');
}

/** 0-1 as a whole percent; nothing to divide is a dash, not 0%. */
export const pct = (r: number | null | undefined) => (r == null || !Number.isFinite(r) ? '—' : `${Math.round(r * 100)}%`);

/** A record's value in words, by its column's kind - on screen, in the PDF and in the printout alike. */
export function cellText(v: string | number | null | undefined, kind: ColumnKind): string {
  if (v == null || v === '') return '—';
  switch (kind) {
    case 'money': return typeof v === 'number' ? formatMoney(v) : String(v);
    case 'number': return typeof v === 'number' ? v.toLocaleString('en-US') : String(v);
    // 0-1 like every rate in the contract; a value over 1 is taken as already a percent
    case 'percent': return typeof v === 'number' ? pct(v > 1 ? v / 100 : v) : String(v);
    case 'date': return formatDate(String(v));
    case 'datetime': return formatDateTime(String(v));
    default: return String(v);
  }
}

/**
 * The people in a `person` cell: the server joins several with ", " (intelligence.rows.ts `joined`).
 * Each is drawn with their face, found by name - the cells carry names only, and a name finds a face
 * only when one person answers to it, so a namesake never lends their photo.
 */
export function peopleOf(v: string | number | null | undefined): { name: string }[] {
  if (v == null || v === '') return [];
  return String(v).split(', ').map((name) => name.trim()).filter(Boolean).map((name) => ({ name }));
}

/** Columns whose total the answer carries and the table adds up. */
export const isSummed = (kind: ColumnKind) => kind === 'money' || kind === 'number';

/** b of a as a percent, for one step of the journey to the next. */
export const share = (b: number, a: number) => (a > 0 ? b / a : null);

/** An extra number a bar carries (`Bar.extra`), or 0. */
export const extraOf = (b: Bar, k: string) => (b.extra && Number.isFinite(b.extra[k]) ? b.extra[k] : 0);

/** A bar's money, when the API sends it: `extra.amount` (or `extra.value`). */
export const amountOf = (b: Bar) => extraOf(b, 'amount') || extraOf(b, 'value');

/**
 * Series colours. Slot 1 is the app's blue (the Top performers bars); the rest follow it in a fixed
 * order checked for colour-blind separation (dataviz validator, light and dark). A colour follows
 * what it means, never a rank: Mango is always slot 2, wherever it appears.
 */
export const SERIES = ['#1E88E5', '#F47230', '#00B894', '#F2A600'] as const;
export const DEAL_BOARD_COLOR = SERIES[0];
export const MANGO_COLOR = SERIES[1];

/** Communication channels in CHANNELS order; Other and Not stated are greys (context, not a series). */
export const CHANNEL_COLOR: Record<Channel, string> = {
  phone: '#1E88E5', line: '#F47230', whatsapp: '#00B894', wechat: '#F2A600', sms: '#EE7FAC', viber: '#008A17',
  messenger: '#6A4CE2', other: '#9CA3AF', unknown: '#CBD5E1',
};

/** Agency classes: the good ones in the series hues, the warnings in the status colours with their words. */
export const CLASS_TONE: Record<AgencyClass, 'success' | 'primary' | 'info' | 'warning' | 'error' | 'default'> = {
  top: 'success', most_customers: 'primary', highest_value: 'primary', new_potential: 'info',
  enquiries_no_sales: 'warning', no_customers_recently: 'warning', stopped: 'error',
};

/**
 * What a bar adds to the filters, by what the chart is drawn by. The API keys a bar by what it is:
 * a salesperson by their employee id, an agency by its id, a project by its name, a day or a month
 * by yyyy-mm-dd or yyyy-mm.
 */
export const narrowBy = {
  seller: (b: Bar): IntelFilters => ({ sellerId: b.key }),
  agency: (b: Bar): IntelFilters => ({ agencyId: b.key }),
  project: (b: Bar): IntelFilters => ({ project: b.key || b.label }),
  period: (b: Bar): IntelFilters => periodNarrow(b.key),
};

/**
 * The column a phone card of records is headed by (owner, 2026-12-28): who or what the row is about -
 * the agency, customer, task, project or salesperson, whichever comes first - else the first column.
 * The agency lists start with Rank, which the card shows as a badge beside the name instead.
 */
const LEAD_KEYS = ['agency', 'customer', 'title', 'project', 'seller'];
export function leadColumn<C extends { key: string; kind: string }>(cols: readonly C[]): C | undefined {
  return cols.find((c) => LEAD_KEYS.includes(c.key) && c.kind !== 'number' && c.kind !== 'money') ?? cols[0];
}

/**
 * What a "Deal board only" row of the units sold says in a detail of the room nobody keyed into the deal
 * (the API's words, api/src/intelligence/intelligence.rows.ts NOT_ENTERED). Shown in grey on a
 * computer; a phone card gathers them into one line.
 */
export const NOT_ENTERED = 'Not entered on the deal';

/** Nothing in the cell: a phone card leaves the line out (a number, even 0, is always shown). */
export const isEmptyCell = (v: unknown): boolean => v === null || v === undefined || v === '';

/** A value that needs the card's whole width: a report, or text longer than a short label. */
export const isWideCell = (c: { kind: string }, v: unknown): boolean => c.kind === 'report' || (typeof v === 'string' && v.length > 22);

// ── the filters each tab shows first ─────────────────────────────────────────────────────────────

/** The pickers of the filter sheet, in the order they stand when no tab says otherwise. */
export const PICK_ORDER = [
  'agencyId', 'sellerId', 'teamId', 'project', 'building', 'unit', 'customer',
  'activity', 'channel', 'customerStatus', 'reservationStatus', 'saleStatus',
] as const satisfies readonly (keyof IntelFilters)[];
export type PickKey = (typeof PICK_ORDER)[number];

/**
 * What each tab of the Management Dashboard is searched by first (owner, 2026-12-29, asked whether the
 * Filters sheet should change with the tab: "Yes, per tab"). The dates, the keyword and the people stay
 * the same on every tab; each tab's own topics come first in the sheet, under "For <the tab>", and
 * every other filter waits under "More filters", still there and still kept.
 */
export const TAB_TOPICS: Record<string, readonly PickKey[]> = {
  overview: ['agencyId', 'sellerId', 'teamId', 'project'],
  communication: ['channel', 'sellerId', 'agencyId', 'teamId'],
  visits: ['activity', 'agencyId', 'sellerId', 'project'],
  customers: ['customerStatus', 'project', 'customer', 'agencyId', 'sellerId'],
  projects: ['project', 'building', 'unit', 'saleStatus'],
  holdings: ['reservationStatus', 'project', 'building', 'unit', 'agencyId', 'sellerId'],
  sales: ['saleStatus', 'project', 'building', 'unit', 'agencyId', 'sellerId'],
  agencies: ['agencyId', 'activity', 'teamId', 'sellerId'],
  sellers: ['sellerId', 'teamId', 'activity'],
  journey: ['customerStatus', 'saleStatus', 'customer', 'project', 'agencyId'],
  tasks: ['sellerId', 'teamId', 'agencyId'],
};

/** A tab's own filters, then the others; every picker once. No tab (or one not listed): all, in order. */
export function tabTopics(section?: string | null): { first: readonly PickKey[]; rest: PickKey[] } {
  const first = (section && TAB_TOPICS[section]) || PICK_ORDER;
  return { first, rest: PICK_ORDER.filter((k) => !first.includes(k)) };
}

/** A day as "5 Dec", in Bangkok. */
const shortDay = (d?: string) => (d ? formatDate(`${d}T00:00:00+07:00`, { day: 'numeric', month: 'short', timeZone: 'Asia/Bangkok' }) : '');

/** The dates as short as they go, for the page bar on a phone: "1–31 Dec", "28 Dec – 3 Jan", "5 Dec". */
export function shortRange(from?: string, to?: string): string {
  if (!from || !to) return shortDay(from || to);
  if (from === to) return shortDay(from);
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8, 10))}–${shortDay(to)}`;
  return `${shortDay(from)} – ${shortDay(to)}`;
}
