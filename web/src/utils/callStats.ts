/**
 * Call statistics for the Call Log page (owner, 2026-11-19: "make the figures clickable" and "show
 * call statistics - who calls the most, how many calls, how many minutes").
 *
 * The page lists at most the newest 5,000 calls, and its four figures used to be counted from that
 * list - so with no date range they quietly meant "since late September" while 24,000+ calls exist.
 * The figures and the per-person table are now folded from the server's GROUPS (`/calls/stats`):
 * every call in the date range, counted per person x direction x status, with talk time and how many
 * carry an AI summary. The page's own filters (direction, status, person, AI) apply to the groups,
 * so a figure always agrees with the filters on screen. Only the free-text search cannot be applied
 * to a group; while it is in use the figures are counted from the loaded rows and say so.
 */

export interface CallGroup {
  /** device name, else the employee's name, else 'Unknown' - the same label the Person filter uses */
  person: string;
  direction: string;
  status: string;
  calls: number;
  talkSec: number;
  withAi: number;
}

/** Statuses counted as "missed / rejected" - one list for the figure, the filter and the table. */
export const MISSED_STATUSES = ['missed', 'rejected', 'failed'];

/** The Status filter's extra value: every missed-like status at once (what the red figure counts). */
export const ANY_MISSED = '__missed';

export interface CallFilters { direction?: string; status?: string; person?: string; aiOnly?: boolean }

export function statusMatches(status: string, wanted?: string): boolean {
  if (!wanted) return true;
  if (wanted === ANY_MISSED) return MISSED_STATUSES.includes(status);
  return status === wanted;
}

/** The groups the page's filters keep. `aiOnly` cannot split a group, so it is applied in totalsOf. */
export function groupsFor(groups: CallGroup[], f: CallFilters): CallGroup[] {
  return groups.filter((g) => (!f.direction || g.direction === f.direction)
    && statusMatches(g.status, f.status)
    && (!f.person || g.person === f.person));
}

export interface CallTotals { calls: number; talkSec: number; withAi: number; missed: number; inbound: number; outbound: number }

/**
 * The figures for the groups kept. With `aiOnly` the call count is the AI count; talk time is then
 * unknown per call, so it is left out (null) rather than shown as the talk time of every call.
 */
export function totalsOf(groups: CallGroup[], aiOnly = false): CallTotals & { talkSecKnown: boolean } {
  const t = { calls: 0, talkSec: 0, withAi: 0, missed: 0, inbound: 0, outbound: 0 };
  for (const g of groups) {
    const n = aiOnly ? g.withAi : g.calls;
    t.calls += n;
    t.talkSec += g.talkSec;
    t.withAi += g.withAi;
    if (MISSED_STATUSES.includes(g.status)) t.missed += n;
    if (g.direction === 'inbound') t.inbound += n;
    if (g.direction === 'outbound') t.outbound += n;
  }
  return { ...t, talkSec: aiOnly ? 0 : t.talkSec, talkSecKnown: !aiOnly };
}

export interface PersonStats { person: string; calls: number; outbound: number; inbound: number; missed: number; talkSec: number; avgSec: number }

export type PersonSort = 'calls' | 'talkSec' | 'outbound' | 'inbound' | 'missed';

/** One row per person, busiest first (by calls, or by talk time); ties by name so the order is stable. */
export function byPerson(groups: CallGroup[], sort: PersonSort = 'calls'): PersonStats[] {
  const m = new Map<string, PersonStats>();
  for (const g of groups) {
    const p = m.get(g.person) ?? { person: g.person, calls: 0, outbound: 0, inbound: 0, missed: 0, talkSec: 0, avgSec: 0 };
    p.calls += g.calls;
    p.talkSec += g.talkSec;
    if (g.direction === 'outbound') p.outbound += g.calls;
    if (g.direction === 'inbound') p.inbound += g.calls;
    if (MISSED_STATUSES.includes(g.status)) p.missed += g.calls;
    m.set(g.person, p);
  }
  const rows = [...m.values()].map((p) => ({ ...p, avgSec: p.calls ? Math.round(p.talkSec / p.calls) : 0 }));
  return rows.sort((a, b) => (b[sort] - a[sort]) || a.person.localeCompare(b.person));
}

/** Talk time for a figure: "12m 05s" under an hour, "103h 30m" above. */
export function fmtTalk(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(s % 60).padStart(2, '0')}s`;
}

/** Whole minutes, for the "how many minutes" column. */
export const minutesOf = (sec: number) => Math.round(sec / 60);
