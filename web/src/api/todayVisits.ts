/**
 * Today's visit plans, as the Dashboard's "Today" card counts them (2026-11-10).
 *
 * ── Why this card changed ───────────────────────────────────────────────────
 *
 * The card used to be called "Today's Appointments" and counted `appointment` rows only. The owner
 * reported it reading (0) and assumed a permission bug — that a manager was being shown a
 * salesperson's narrow slice. It was not: for a company-level role the appointment query applies no
 * filter at all, so (0) meant there were no appointment rows for today. The same card's 30-day
 * block read "3 Booked", which is the real shape of that table: this team barely uses it.
 *
 * Their daily work is `visitPlan` rows, in a different table, reached from a different screen. So
 * the card was counting the wrong entity for how this company works, and no amount of widening the
 * permission could have made it non-zero. The fix is to count the other entity too, and to retitle
 * the card "Today" so the heading names what it actually covers.
 *
 * ── Two entities, two blocks, never one number ──────────────────────────────
 *
 * Appointments and visits stay in separate blocks with separate counts. A single "Today (14)"
 * summing both would be the mistake this codebase keeps making — a figure whose unit is two
 * different things, which no list can then honestly open. See `agency-care-two-rules-one-person`.
 *
 * ── Why this file has no axios import ───────────────────────────────────────
 *
 * Same reason as `todayTiles.ts`: the api jest config cannot load `api/client.ts` (it reads
 * `import.meta.env`), so any logic a test needs must sit in a module that imports nothing but
 * types. The fetch itself stays in the component.
 */

import { planCategoryName } from '../utils/planCategory';
import type { ReportState } from '../components/ReportMark';

/** A visit plan as `GET /visits/plans?date=` returns it, narrowed to what the card reads. */
export interface TodayVisitRow {
  id: string;
  planDate: string;
  planTime?: string | null;
  status: string;
  workflowTemplate?: string | null;
  communicationType?: string | null;
  plannedCommunicationType?: string | null;
  communicationAt?: string | null;
  agency: { id: string; code: string; name: string };
  employee: { id: string; name: string; code: string };
  checkin?: { checkinAt?: string | null; checkOutAt?: string | null } | null;
  report?: { id: string; summary?: string | null } | null;
  /** What the seller wrote (api/src/common/written-report.ts). */
  written?: string | null;
  /** What it was planned for, in words, and what was asked for. */
  about?: string | null;
  requestDetails?: string | null;
  /** The server's one rule for "was it made, is the report written" (api/src/common/activity-progress.ts). */
  reportState?: ReportState;
  worked?: boolean;
  followUpMissing?: boolean;
}

/** What the figures read: the same fields on this card and on Activity Plan. */
export type VisitProgressRow = Pick<TodayVisitRow, 'status' | 'report' | 'reportState' | 'worked'>;

/**
 * `VisitStatus` in three groups. `rescheduled` and `postponed` sit with `cancelled` rather than with
 * "still to go": a plan moved to another day is not work left in today, and counting it as
 * outstanding would make the card permanently red.
 */
const DONE = ['done'] as const;
const TO_GO = ['pending', 'waiting_confirmation', 'confirmed', 'on_route'] as const;
const OFF = ['cancelled', 'rescheduled', 'postponed'] as const;

export const VISIT_TILES = ['done', 'reported', 'missing', 'toGo', 'off'] as const;
export type VisitTile = (typeof VISIT_TILES)[number];

/**
 * Every member of the `VisitStatus` enum, as the three buckets above already name them.
 *
 * Composed, never written out again: this vocabulary already exists in `schema.prisma` and in the
 * server's own `VISIT_STATUS_VALUES`, and a third hand-written copy on the web side is how `/plans`
 * would start sending a status the server refuses — which does not fail loudly, it returns an empty
 * list. `visit-plan-status-vocabulary.spec.ts` holds the three in agreement.
 */
export const VISIT_STATUS_NAMES: readonly string[] = [...TO_GO, ...DONE, ...OFF];

export const VISIT_TILE_LABEL: Record<VisitTile, string> = {
  done: 'Made',
  reported: 'Report written',
  missing: 'Report missing',
  toGo: 'Still to go',
  off: 'Cancelled or moved',
};

/** The server says so; a page still open from before the rule falls back to the status. */
const isMade = (r: VisitProgressRow): boolean => r.worked ?? r.status === 'done';
const isWritten = (r: VisitProgressRow): boolean => (r.reportState ? r.reportState === 'written' : isMade(r) && !!r.report);

/**
 * Which tile a row belongs to: the filter of the table under the figures, and of Activity Plan.
 *
 * Made / still to go / cancelled or moved share the day out: every plan is in exactly one. Made is
 * "it happened" (2026-12-08): a call made without its Next Action is made, although its status still
 * reads Pending. The two report tiles OVERLAP them and are labelled that way on the card.
 */
export function visitTileMatches(tile: VisitTile, r: VisitProgressRow): boolean {
  switch (tile) {
    case 'done': return isMade(r);
    case 'reported': return isWritten(r);
    case 'missing': return r.reportState ? r.reportState === 'missing' : isMade(r) && !isWritten(r);
    case 'toGo': return !isMade(r) && (TO_GO as readonly string[]).includes(r.status);
    case 'off': return !isMade(r) && (OFF as readonly string[]).includes(r.status);
  }
}

export interface VisitFigures {
  planned: number;
  done: number;
  reported: number;
  missing: number;
  toGo: number;
  off: number;
  /**
   * A status the three buckets do not recognise. Reported rather than folded into one of them:
   * silently absorbing an unknown value is how a card starts disagreeing with its own list, and
   * `VisitStatus` can gain a value without this file hearing about it.
   */
  unclassified: number;
}

/**
 * The figures, counted from the SAME rows the table shows — not from a second endpoint.
 *
 * This is the whole reason the card can be clicked honestly: `planned` is `rows.length`, and every
 * tile is a filter over that same array. A summary fetched separately from its list is how a tile
 * reading 3 opens a list of 7 with nothing on screen saying which is right.
 */
export function visitFigures(rows: readonly VisitProgressRow[]): VisitFigures {
  const n = (t: VisitTile) => rows.filter((r) => visitTileMatches(t, r)).length;
  const done = n('done');
  const toGo = n('toGo');
  const off = n('off');
  return {
    planned: rows.length,
    done,
    reported: n('reported'),
    missing: n('missing'),
    toGo,
    off,
    unclassified: rows.length - done - toGo - off,
  };
}

/** The scheduled time as a 24h clock, or '' for a plan made before `planTime` existed. */
export function visitClock(r: TodayVisitRow): string {
  if (r.planTime && /^\d{1,2}:\d{2}/.test(r.planTime)) return r.planTime.slice(0, 5);
  const stamp = r.checkin?.checkinAt ?? r.communicationAt;
  if (!stamp) return '';
  const d = new Date(stamp);
  return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/** The category in words; an activity with none is a visit. */
export const visitCategoryLabel = (r: TodayVisitRow): string => planCategoryName(r) || 'Visit';
