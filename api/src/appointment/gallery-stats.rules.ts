/**
 * Gallery Appointments — the Dashboard's figures, as plain functions so every number can be tested
 * against a fixed set of appointments.
 *
 * Nothing here changes an appointment. "Late" in particular is only a label: a customer can turn up
 * very late, so an appointment stays open until someone marks the arrival or a no-show.
 */
import { isDayString } from '../common/day-range';

export type DisplayStatus ='upcoming' | 'late' | 'postponed' | 'arrived' | 'no_show' | 'cancelled';

export interface StatusInput { status: string; startTime: Date; postponeCount: number }

/** What the Dashboard chip says. An open appointment whose time has passed reads "Late". */
export function displayStatus(a: StatusInput, now = new Date()): DisplayStatus {
  if (a.status === 'cancelled') return 'cancelled';
  if (a.status === 'no_show') return 'no_show';
  if (a.status === 'checked_in' || a.status === 'completed') return 'arrived';
  if (a.startTime <= now) return 'late';
  return a.postponeCount > 0 ? 'postponed' : 'upcoming';
}

export interface TodayFigures {
  booked: number; // everything booked for today except cancelled
  arrived: number;
  toCome: number; // upcoming + postponed-to-today, not yet started
  late: number;
  noShow: number;
  cancelled: number;
  movedAway: number; // first booked for today, postponed to another day
}

export function todayFigures(list: StatusInput[], movedAway: number, now = new Date()): TodayFigures {
  const f: TodayFigures = { booked: 0, arrived: 0, toCome: 0, late: 0, noShow: 0, cancelled: 0, movedAway };
  for (const a of list) {
    const s = displayStatus(a, now);
    if (s === 'cancelled') { f.cancelled++; continue; }
    f.booked++;
    if (s === 'arrived') f.arrived++;
    else if (s === 'late') f.late++;
    else if (s === 'no_show') f.noShow++;
    else f.toCome++;
  }
  return f;
}

// ── Period figures ─────────────────────────────────────────────────────────────

export interface StatsRow {
  id: string;
  status: string;
  source: string | null;
  directChannel: string | null;
  meetingMode: string | null;
  saleId: string | null;
  startTime: Date;
  checkInAt: Date | null;
  postponeCount: number;
  leadId: string | null;
}

export interface DealRow { leadId: string | null; createdAt: Date; soldAt: Date | null }

/** A rate with the numbers behind it, so the page can say "7 of 9" and not only "78%". */
export interface Rate { count: number; of: number; pct: number | null }
const rate = (count: number, of: number): Rate => ({ count, of, pct: of > 0 ? Math.round((count / of) * 100) : null });

const isArrived = (s: string) => s === 'checked_in' || s === 'completed';

export function sourceKey(r: Pick<StatsRow, 'source' | 'directChannel'>): 'agency' | 'online' | 'call' {
  if (r.source === 'agency') return 'agency';
  return r.directChannel === 'call' ? 'call' : 'online';
}

/** The appointments of a period whose time has come or that arrived: show-up is counted over these, a meeting next week is not a no-show yet. */
const isDue = (r: StatsRow, now: Date) => r.status !== 'cancelled' && (r.startTime <= now || isArrived(r.status));

function dealsByLeadOf(deals: DealRow[]): Map<string, DealRow[]> {
  const m = new Map<string, DealRow[]>();
  for (const d of deals) if (d.leadId) m.set(d.leadId, [...(m.get(d.leadId) ?? []), d]);
  return m;
}

/** An arrival's deals: a deal on the same lead, opened on or after the arrival. Null when the appointment has no lead. */
function afterArrival(r: StatsRow, dealsByLead: Map<string, DealRow[]>): DealRow[] | null {
  if (!r.leadId) return null;
  return (dealsByLead.get(r.leadId) ?? []).filter((d) => r.checkInAt && d.createdAt >= r.checkInAt);
}

export function periodFigures(rows: StatsRow[], deals: DealRow[], now = new Date()) {
  const booked = rows.length;
  const cancelled = rows.filter((r) => r.status === 'cancelled').length;
  const arrivedRows = rows.filter((r) => isArrived(r.status));
  const noShow = rows.filter((r) => r.status === 'no_show').length;
  const postponed = rows.filter((r) => r.postponeCount > 0).length;
  const due = rows.filter((r) => isDue(r, now));

  const bySource = { agency: 0, online: 0, call: 0 };
  const byMode = { marina_office: 0, online_meeting: 0, project_visit: 0 } as Record<string, number>;
  const bySale = new Map<string, { booked: number; arrived: number }>();
  for (const r of rows) {
    if (r.status === 'cancelled') continue;
    bySource[sourceKey(r)]++;
    if (r.meetingMode && r.meetingMode in byMode) byMode[r.meetingMode]++;
    if (r.saleId) {
      const s = bySale.get(r.saleId) ?? { booked: 0, arrived: 0 };
      s.booked++;
      if (isArrived(r.status)) s.arrived++;
      bySale.set(r.saleId, s);
    }
  }

  // appointment → arrived → deal: a deal on the same lead, opened on or after the arrival
  const dealsByLead = dealsByLeadOf(deals);
  let deal = 0;
  let sold = 0;
  let arrivedWithLead = 0;
  for (const r of arrivedRows) {
    const after = afterArrival(r, dealsByLead);
    if (!after) continue;
    arrivedWithLead++;
    if (after.length) deal++;
    if (after.some((d) => d.soldAt)) sold++;
  }

  return {
    booked,
    cancelled,
    arrived: arrivedRows.length,
    noShow,
    showUp: rate(arrivedRows.length, due.length),
    postponeRate: rate(postponed, booked),
    cancelRate: rate(cancelled, booked),
    bySource,
    byMode,
    bySale: [...bySale.entries()]
      .map(([saleId, s]) => ({ saleId, ...s }))
      .sort((a, b) => b.booked - a.booked || b.arrived - a.arrived)
      .slice(0, 10),
    funnel: { booked: booked - cancelled, arrived: arrivedRows.length, arrivedWithLead, deal, sold },
  };
}

// ── The appointments behind a figure ───────────────────────────────────────────

/**
 * Every figure of the period block opens the appointments it counted (owner, 2026-12-29: "make
 * this dashboard interactive: when we click it, show us the data and the report list of the figures
 * we click on").
 *
 * One key per figure on the page, and `figureRows` picks with the same tests `periodFigures` counts
 * with, so a list always holds exactly the number on the figure that opened it
 * (gallery-stats.spec.ts holds every key to its count).
 */
export const FIGURES = [
  'booked', // all booked in the period, cancelled ones included (the "Booked" figure)
  'arrived', // arrived: the show-up count and the funnel's "Arrived"
  'due', // what show-up is counted over: not cancelled, and its time has come or it arrived
  'postponed', // postponed at least once
  'cancelled',
  'noShow',
  'live', // booked and not cancelled: the funnel's "Booked"
  'deal', // arrived, and a deal opened on its lead on or after the arrival
  'sold', // ... and that deal sold
] as const;
export type PlainFigure = (typeof FIGURES)[number];
export type SourceKey = ReturnType<typeof sourceKey>;
export type FigureKey = PlainFigure | `source:${SourceKey}` | `mode:${string}` | `sale:${string}`;

const SOURCES: SourceKey[] = ['agency', 'online', 'call'];

/** A figure key from the address, or null for anything else. */
export function parseFigure(raw: unknown): FigureKey | null {
  if (typeof raw !== 'string') return null;
  if ((FIGURES as readonly string[]).includes(raw)) return raw as PlainFigure;
  const m = /^(source|mode|sale):([\w-]{1,64})$/.exec(raw);
  if (!m) return null;
  if (m[1] === 'source' && !SOURCES.includes(m[2] as SourceKey)) return null;
  return raw as FigureKey;
}

/** Does the figure need the deals of the arrivals' leads to pick its appointments? */
export const figureNeedsDeals = (f: FigureKey) => f === 'deal' || f === 'sold';

/** The appointments a figure counted, picked by the same tests `periodFigures` counts with. */
export function figureRows<R extends StatsRow>(rows: R[], deals: DealRow[], figure: FigureKey, now = new Date()): R[] {
  const live = (r: R) => r.status !== 'cancelled';
  const [kind, value] = figure.includes(':') ? (figure.split(/:(.*)/s) as [string, string]) : [figure, ''];
  switch (kind) {
    case 'booked': return rows;
    case 'arrived': return rows.filter((r) => isArrived(r.status));
    case 'due': return rows.filter((r) => isDue(r, now));
    case 'postponed': return rows.filter((r) => r.postponeCount > 0);
    case 'cancelled': return rows.filter((r) => r.status === 'cancelled');
    case 'noShow': return rows.filter((r) => r.status === 'no_show');
    case 'live': return rows.filter(live);
    case 'deal':
    case 'sold': {
      const dealsByLead = dealsByLeadOf(deals);
      return rows.filter((r) => {
        if (!isArrived(r.status)) return false;
        const after = afterArrival(r, dealsByLead);
        return !!after && (kind === 'deal' ? after.length > 0 : after.some((d) => d.soldAt));
      });
    }
    case 'source': return rows.filter((r) => live(r) && sourceKey(r) === value);
    case 'mode': return rows.filter((r) => live(r) && r.meetingMode === value);
    case 'sale': return rows.filter((r) => live(r) && r.saleId === value);
    default: return [];
  }
}

/** The office visit an arrival made, as the figure lists read it. */
export type FigureVisit = {
  id: string;
  visitNo: string;
  status: string;
  note: string | null;
  result: string | null;
  discussionTopics: string[];
  nextAction: string | null;
  nextVisitDate: Date | null;
  photos: unknown;
};

/** One appointment's visit report in a figure list. */
export type FigureReport = {
  visitId: string;
  visitNo: string;
  /** The salesperson completed the report (on My Day). */
  done: boolean;
  /** False when this person may not open the visit: then only `done` is given, no words. */
  mayRead: boolean;
  /** What was talked about: the topics picked, else the text typed (the visit form keeps it in `note`). */
  topics: string | null;
  result: string | null;
  nextPlan: string | null;
  /** yyyy-mm-dd */
  nextDate: string | null;
  photoCount: number;
};

/**
 * The report of an appointment's visit, for the lists the figures open (owner, 2026-12-30: "show us the
 * data information and if report have how report also clear"). Whether it is done is already on the
 * appointment for whoever sees the row; its words go only to someone who may open the visit itself,
 * the visit page's own rule (`mayOpenOfficeVisit`), so a list never shows more than that page would.
 */
export function figureReport(v: FigureVisit, mayRead: boolean): FigureReport {
  const base = { visitId: v.id, visitNo: v.visitNo, done: v.status === 'completed', mayRead };
  if (!mayRead) return { ...base, topics: null, result: null, nextPlan: null, nextDate: null, photoCount: 0 };
  const text = (x: string | null) => (x ?? '').trim() || null;
  const picked = (v.discussionTopics ?? []).map((t) => t.trim()).filter(Boolean);
  return {
    ...base,
    topics: picked.length ? picked.join(', ') : text(v.note),
    result: text(v.result),
    nextPlan: text(v.nextAction),
    nextDate: v.nextVisitDate ? v.nextVisitDate.toISOString().slice(0, 10) : null,
    photoCount: Array.isArray(v.photos) ? v.photos.length : 0,
  };
}

/** A period of Bangkok dates, at most a year; defaults to the last 30 days including today. */
export function statsRange(from?: string, to?: string, today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' })) {
  // `isDayString`, not a bare shape regex: `2026-02-30` matches the shape but is not a day, and it
  // used to pass straight through and then parse as 2 MARCH — a range two days off, silently.
  const t = isDayString(to) ? (to as string) : today;
  const defFrom = new Date(`${t}T00:00:00Z`);
  defFrom.setUTCDate(defFrom.getUTCDate() - 29);
  let f = isDayString(from) ? (from as string) : defFrom.toISOString().slice(0, 10);
  if (f > t) f = t;
  const cap = new Date(`${t}T00:00:00Z`);
  cap.setUTCDate(cap.getUTCDate() - 365);
  if (new Date(`${f}T00:00:00Z`) < cap) f = cap.toISOString().slice(0, 10);
  return { from: f, to: t };
}
