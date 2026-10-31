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

export function periodFigures(rows: StatsRow[], deals: DealRow[], now = new Date()) {
  const booked = rows.length;
  const cancelled = rows.filter((r) => r.status === 'cancelled').length;
  const arrivedRows = rows.filter((r) => isArrived(r.status));
  const noShow = rows.filter((r) => r.status === 'no_show').length;
  const postponed = rows.filter((r) => r.postponeCount > 0).length;
  // show-up counts only appointments whose time has come — a meeting next week is not a no-show yet
  const due = rows.filter((r) => r.status !== 'cancelled' && (r.startTime <= now || isArrived(r.status)));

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
  const dealsByLead = new Map<string, DealRow[]>();
  for (const d of deals) if (d.leadId) dealsByLead.set(d.leadId, [...(dealsByLead.get(d.leadId) ?? []), d]);
  let deal = 0;
  let sold = 0;
  let arrivedWithLead = 0;
  for (const r of arrivedRows) {
    if (!r.leadId) continue;
    arrivedWithLead++;
    const after = (dealsByLead.get(r.leadId) ?? []).filter((d) => r.checkInAt && d.createdAt >= r.checkInAt);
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
