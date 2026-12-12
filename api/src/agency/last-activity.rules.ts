import { activityKindOf } from '../common/activity-label';
import { planTypeLabel } from '../common/report-types';
import { withoutSystemTags } from '../common/written-report';

/**
 * Each agency's last activity, and what the seller last wrote about it (manager, 2026-12-12, on the
 * agency list: "need to show last visit date, last call date, and the text the seller entered, and
 * filter by category (visit, call, sold, text) so we can see each agency's last activity and whether
 * our team cares for it").
 *
 * ── One classification ───────────────────────────────────────────────────────
 *
 * WE VISITED and CALLS count plans by their template alone (reporting-metrics R2), so a Matrix "C"
 * tick - a plan with `actionType: 'call'` and no template - is in neither. The work ledger and the
 * Home feed read the plan the other way, template first and action second (`activityKindOf`). The
 * LAST dates here are new, so they read every worked plan that one way, and the counts beside them
 * stay exactly what they were:
 *
 *   visit   a worked plan whose kind is a site visit (a plan that says nothing is one, as always)
 *   call    a worked Call / Text plan recorded or planned as a call (neither said: a call), a worked
 *           call_followup or Matrix C plan, a done Matrix C tick, or a connected outgoing phone call
 *   text    a worked Call / Text plan recorded or planned as a text, a worked LINE plan, a done
 *           Matrix L tick (an L tick never becomes a plan, so the tick is the only record of it)
 *   sale    the last sale (SALE_DATE_BASIS)
 *
 * A report-only type (an agency that called US, an old customer ...) is none of the four: it is not
 * a visit, call or text our team made.
 *
 * Pure: no Prisma, so a test and the web's copy of the labels can be checked against it.
 */

/** What a plan was, in the words the timeline and the list use. `text` is a Call / Text sent as a message. */
export type PlanKind = 'visit' | 'call' | 'text' | 'line' | 'visit_us' | 'bring_customer' | 'event' | 'other';

export interface PlanKindFields {
  workflowTemplate?: string | null;
  actionType?: string | null;
  /** What was recorded when the call or message happened. */
  communicationType?: string | null;
  /** What was chosen when the plan was made. */
  plannedCommunicationType?: string | null;
}

/** Call or text: what was recorded wins over what was planned (as planTypeLabel); neither said is a call. */
export function callOrText(p: PlanKindFields): 'call' | 'text' {
  const said = [p.communicationType, p.plannedCommunicationType].find((v) => v === 'call' || v === 'text');
  return said === 'text' ? 'text' : 'call';
}

/** The kind of a plan: `activityKindOf` (template first, action second), with a Call / Text split in two. */
export function planKind(p: PlanKindFields): PlanKind {
  const k = activityKindOf(p);
  if (k === 'call') return callOrText(p);
  if (k === 'plan') return 'visit';
  return k;
}

export const PLAN_KIND_LABEL: Record<PlanKind, string> = {
  visit: 'Site visit',
  call: 'Call',
  text: 'Text',
  line: 'LINE',
  visit_us: 'Visit us',
  bring_customer: 'Bring customer',
  event: 'Event',
  other: 'Other',
};

/**
 * What a plan is called on the timeline: the type the seller picked ("Call Agency", "Text Agency",
 * "We Visit the Agency Office", "Old Customer"), else its kind's own word - so a Matrix C plan, which
 * has no type, reads "Call" and not "Site visit".
 */
export function planKindLabel(p: PlanKindFields): string {
  return planTypeLabel(p) ?? PLAN_KIND_LABEL[planKind(p)];
}

// ── The last activity of each kind ────────────────────────────────────────────

export type LastActivityKind = 'visit' | 'call' | 'text' | 'sale';

/** On the same day, the first of these names the activity (the order the list's columns read). */
export const LAST_ACTIVITY_ORDER: readonly LastActivityKind[] = ['visit', 'call', 'text', 'sale'];

/** Which of the list's three activity columns a worked plan counts in; null for none. */
export function lastKindOfPlan(p: PlanKindFields): 'visit' | 'call' | 'text' | null {
  const k = planKind(p);
  if (k === 'visit' || k === 'call') return k;
  if (k === 'text' || k === 'line') return 'text';
  return null;
}

/** The Matrix ticks read as an activity: V and C also make plans (the same day either way); L never does. */
export const MARK_LAST_KIND: Readonly<Record<string, 'visit' | 'call' | 'text'>> = { visit: 'visit', call: 'call', line: 'text' };
export const MARK_LAST_TYPES = Object.keys(MARK_LAST_KIND);

export interface LastDates {
  visit?: string;
  call?: string;
  text?: string;
}

/** Keeps the latest day of one kind for one agency. Days are yyyy-mm-dd, so they compare as text. */
export function noteLastDay(
  into: Map<string, LastDates>, agencyId: string | null | undefined, kind: 'visit' | 'call' | 'text' | null | undefined,
  day: string | null | undefined,
): void {
  if (!agencyId || !kind || !day) return;
  const d = into.get(agencyId) ?? {};
  if (!d[kind] || day > d[kind]!) d[kind] = day;
  into.set(agencyId, d);
}

export interface LastActivity {
  date: string;
  kind: LastActivityKind;
}

/** The newest of the last visit, call, text and sale; on one day the first in LAST_ACTIVITY_ORDER. Null when none. */
export function lastActivityOf(d: LastDates & { sale?: string | null }): LastActivity | null {
  let best: LastActivity | null = null;
  for (const kind of LAST_ACTIVITY_ORDER) {
    const date = d[kind];
    if (date && (!best || date > best.date)) best = { date, kind };
  }
  return best;
}

export const LAST_ACTIVITY_BASIS = {
  lastVisit: 'The latest worked plan that was a site visit (the plan\'s type first, its action second).',
  lastCall: 'The latest call we made: a worked Call / Text plan made as a call, a Matrix C, or a connected outgoing phone call.',
  lastText: 'The latest text we sent: a worked Call / Text plan made as a text, a LINE plan or a Matrix L.',
  lastActivity: 'The newest of the last visit, call, text and sale.',
  latestNote: 'The newest words a seller wrote about the agency: a visit report, a conversation, a note on the agency or on '
    + 'one of its customers or deals, an office visit, a phone call summary or a Matrix note.',
} as const;

// ── What the seller last wrote ────────────────────────────────────────────────

export type LatestNoteKind =
  | 'visit_report' | 'conversation' | 'agency_note' | 'customer_note' | 'office_visit' | 'phone_call' | 'matrix' | 'deal_follow_up';

/** Enough to read in a table cell's hover; the agency's timeline has the rest. */
export const LATEST_NOTE_MAX = 300;

export interface LatestNote {
  text: string;
  /** When it was written, as an ISO instant. */
  date: string;
  byName: string | null;
  byUserId: string | null;
  byEmployeeId: string | null;
  kind: LatestNoteKind;
}

export interface LatestNoteRow {
  agencyId: string | null;
  text: string | null;
  at: Date | string | null;
  byName?: string | null;
  byUserId?: string | null;
  byEmployeeId?: string | null;
  kind: string;
}

/** One row of the latest-note query as the list shows it: one line, system tags out, cut at LATEST_NOTE_MAX. */
export function latestNoteOf(r: LatestNoteRow): LatestNote | null {
  const text = withoutSystemTags(r.text).replace(/\s+/g, ' ').trim();
  const at = r.at instanceof Date ? r.at : r.at ? new Date(r.at) : null;
  if (!r.agencyId || !text || !at || Number.isNaN(at.getTime())) return null;
  return {
    text: text.length > LATEST_NOTE_MAX ? `${text.slice(0, LATEST_NOTE_MAX - 1).trimEnd()}…` : text,
    date: at.toISOString(),
    byName: r.byName?.trim() || null,
    byUserId: r.byUserId ?? null,
    byEmployeeId: r.byEmployeeId ?? null,
    kind: r.kind as LatestNoteKind,
  };
}
