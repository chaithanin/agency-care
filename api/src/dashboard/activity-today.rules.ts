import type { Prisma } from '@prisma/client';
import { OFF_PLAN_STATUSES } from '../common/activity-progress';

/**
 * "Total Salespeople Activity Today", and the records behind each of its numbers (2026-12-08: "make
 * this interactive, if we click the data it opens the data, so we can see the report of the seller").
 *
 * Four kinds, counted and listed by ONE condition each, so a number and its list hold the same rows:
 *
 *   visit   check-ins at an agency
 *   call    the phone call log
 *   text    messages recorded on a Call / Text activity
 *   office  office visits
 *
 * The line used to read "Call / Text" and counted the call log alone, which holds phone calls and no
 * text at all. The two are apart now. A call recorded on an activity is NOT added to `call`: the phone
 * log has the same call already, and the day would count it twice.
 */
export const ACTIVITY_KINDS = ['visit', 'call', 'text', 'office'] as const;
export type ActivityTodayKind = (typeof ACTIVITY_KINDS)[number];

export const isActivityKind = (v: unknown): v is ActivityTodayKind => (ACTIVITY_KINDS as readonly unknown[]).includes(v);

/** `scope` is the Dashboard's team / seller filter; null is everybody. */
export function activityTodayWhere(
  day: { start: Date; endExclusive: Date }, scope: { empIds: string[]; userIds: string[] } | null,
) {
  const at = { gte: day.start, lt: day.endExclusive };
  const own = scope ? { employeeId: { in: scope.empIds } } : {};
  return {
    visit: { checkinAt: at, ...own } satisfies Prisma.VisitCheckinWhereInput,
    // the day it was MADE, as the Calls page counts it: the phones send their log later, some after midnight
    call: { OR: [{ startedAt: at }, { startedAt: null, createdAt: at }], ...own } satisfies Prisma.CallHistoryWhereInput,
    text: {
      communicationType: 'text', communicationAt: at, status: { notIn: OFF_PLAN_STATUSES as never }, ...own,
    } satisfies Prisma.VisitPlanWhereInput,
    office: {
      visitAt: at, deletedAt: null,
      ...(scope ? { OR: [{ saleId: { in: scope.userIds } }, { saleIds: { hasSome: scope.userIds } }] } : {}),
    } satisfies Prisma.OfficeVisitWhereInput,
  };
}

/** `callText` is the one figure an older page still reads: the calls and the texts together. */
export function activityFigures(n: Record<ActivityTodayKind, number>) {
  return {
    visitAgency: n.visit, calls: n.call, texts: n.text, callText: n.call + n.text, officeVisit: n.office,
    total: ACTIVITY_KINDS.reduce((s, k) => s + n[k], 0),
  };
}

// ─── the call log's rows ──────────────────────────────────────────────────────────────────────

export interface CallRow {
  employeeId: string | null; direction: string; fromNumber: string | null; toNumber: string | null;
  contactName: string | null; status: string; durationSec: number | null; summary: string | null; followUp: string | null;
}

/**
 * The call page shows a team lead their own calls only, and the Dashboard shows them the company's
 * number. So every call is in the list, and who was on the line and what was said are sent only to
 * those the call page shows them to.
 */
export interface CallReader { everything: boolean; employeeId: string | null }
export const mayReadCall = (r: CallReader, c: Pick<CallRow, 'employeeId'>) =>
  r.everything || (!!r.employeeId && c.employeeId === r.employeeId);

/** "Outgoing · 2 min 05 s", "Incoming · missed". */
export function callLine(c: Pick<CallRow, 'direction' | 'status' | 'durationSec'>): string {
  const way = c.direction === 'inbound' ? 'Incoming' : 'Outgoing';
  const s = c.durationSec ?? 0;
  if (c.status !== 'completed') return `${way} · ${c.status.replace(/_/g, ' ')}`;
  if (!s) return way;
  return `${way} · ${s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`}`;
}

/** The other end of the call. */
export const callNumber = (c: Pick<CallRow, 'direction' | 'fromNumber' | 'toNumber'>) =>
  (c.direction === 'inbound' ? c.fromNumber : c.toNumber) ?? null;

export function callWritten(c: Pick<CallRow, 'summary' | 'followUp'>): string | null {
  return [c.summary?.trim(), c.followUp?.trim() && `Follow-up: ${c.followUp.trim()}`].filter(Boolean).join('\n') || null;
}

/**
 * The seller writes about a call on the activity, not in the phone log. The report belongs to the same
 * seller's call to the same agency on the same day; nothing looser is matched.
 */
export const callActivityKey = (employeeId?: string | null, agencyId?: string | null) =>
  employeeId && agencyId ? `${employeeId}:${agencyId}` : null;
