import type { Sight } from '../common/customer-sight';
import { isOffPlan, isWorked, type ProgressPlan } from '../common/activity-progress';
import { withoutSystemTags } from '../common/written-report';
import { followUpTitle } from '../deals/deal-activity.rules';
import { noteText } from '../deals/seller-report';
import { APPOINTMENT_MARK_NOTE } from '../agency-matrix/matrix-letters.rules';
import type { ExtraEvent } from './timeline-extra.rules';
import { noteFacts, withoutEmptyFields } from '../home/feed-facts.rules';
import { REPORT_KEY } from '../deals/online-follow-up.rules';

/**
 * The seller's activities on the agency's own history, and the plans still ahead kept apart (manager,
 * 2026-12-12: "all seller activities under each agency need to show in the agency activities at the
 * top").
 *
 * What was wrong, on Trivedi Real Estate: the deal of its customer Khun Pallavi had a "Last report"
 * - a note on the customer written that afternoon - and the agency's Activity tab did not show it,
 * while two visits planned for later in December sat at the top. Two faults:
 *
 *   - A plan is dated by its plan day, and the list is newest first, so every plan made for next
 *     week stood above everything that had happened; and the 100 plans read were the newest by plan
 *     day, so plans ahead used up the room of the ones that had been made.
 *   - The history never read what a seller writes about the agency's CUSTOMERS and DEALS (notes and
 *     conversations on the customer, follow-ups on the deal), their phone calls, the notes on the
 *     agency itself (shown only as "Profile updated"), or a Matrix tick's own note - and an L or E
 *     tick, which never becomes a plan, was not there at all.
 *
 * Now the plans and appointments that have not happened yet go to UPCOMING, read by their own query,
 * and the history is what happened, newest first, with those sources added. Pure: the service reads
 * the rows, these say what the history shows of them.
 */

// ── Upcoming or happened ──────────────────────────────────────────────────────

/** happened: it took place. closed: cancelled, moved or missed - it will not. open: still waiting. */
export type HappenedState = 'happened' | 'open' | 'closed';

/**
 * Does an entry belong in Upcoming rather than the history? `day` and `today` are Bangkok days.
 *
 * A date after today that has not happened is ahead, whatever its status says (a plan for next week
 * that was cancelled still does not belong above this morning's visit). Today's is ahead only while
 * it is still waiting; once it happened, or was called off, it is history. Anything earlier is
 * history - a plan whose day passed with nothing done is a missed plan, and the history says so.
 */
export function isUpcoming(day: string | null | undefined, today: string, state: HappenedState): boolean {
  if (!day || state === 'happened') return false;
  if (day > today) return true;
  return day === today && state === 'open';
}

/** A plan happened when it was worked (activity-progress); cancelled, moved or postponed it will not. */
export function planState(p: ProgressPlan): HappenedState {
  if (isWorked(p)) return 'happened';
  return isOffPlan(p) ? 'closed' : 'open';
}

const APPOINTMENT_HAPPENED = ['completed', 'done', 'checked_in'];
const APPOINTMENT_CLOSED = ['cancelled', 'no_show', 'rejected', 'rescheduled'];

export function appointmentState(status: string | null | undefined): HappenedState {
  const s = String(status ?? '');
  if (APPOINTMENT_HAPPENED.includes(s)) return 'happened';
  return APPOINTMENT_CLOSED.includes(s) ? 'closed' : 'open';
}

export function markState(status: string | null | undefined): HappenedState {
  return status === 'done' ? 'happened' : status === 'cancelled' ? 'closed' : 'open';
}

/** The most rows of each source the history reads, newest first. Upcoming has its own room. */
export const TIMELINE_CAPS = {
  pastPlans: 100,
  upcomingPlans: 50,
  appointments: 50,
  customerReports: 200,
  phoneCalls: 100,
  agencyNotes: 100,
  dealFollowUps: 100,
  matrixMarks: 200,
} as const;

// ── Who did it ────────────────────────────────────────────────────────────────

export interface PersonRef { id: string; name: string; userId?: string | null }

export interface People {
  /** Logins, by user id. */
  users: ReadonlyMap<string, PersonRef>;
  /** Staff records, by employee id. */
  employees: ReadonlyMap<string, PersonRef>;
}

const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

// ── Notes and conversations on the agency's customers ─────────────────────────

export interface CustomerNoteRow {
  id: string;
  customerLeadId: string;
  kind: string;
  data: unknown;
  createdById: string | null;
  createdAt: Date;
}

export interface DealRef {
  id: string;
  leadId?: string | null;
  customerName?: string | null;
  projectName?: string | null;
  unit?: string | null;
}

/**
 * A note or conversation on a customer of the agency - what the deal shows as its "Last report"
 * ("Note on the customer"). The customer is the agency's when the lead is registered to it, or when
 * one of the customer's deals is with it (`via`). Each record once, whichever way it was found.
 * A record with nothing written is not a report and is left out.
 */
export function customerReportEvents(
  rows: readonly CustomerNoteRow[],
  ctx: { agencyLeadIds: ReadonlySet<string>; leadNames: ReadonlyMap<string, string>; dealOfLead: ReadonlyMap<string, DealRef>; people: People },
): ExtraEvent[] {
  const seen = new Set<string>();
  const out: ExtraEvent[] = [];
  for (const r of rows) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    // "Buyer type: null." from an outside writer says only that nothing was known (feed-facts.rules)
    const text = withoutEmptyFields(noteText(r.data));
    if (!text) continue;
    const deal = ctx.dealOfLead.get(r.customerLeadId);
    const leadName = ctx.leadNames.get(r.customerLeadId) || clean(deal?.customerName);
    const customer = leadName || 'a customer';
    const data = (r.data && typeof r.data === 'object' ? r.data : {}) as Record<string, unknown>;
    const by = r.createdById ? ctx.people.users.get(r.createdById) : undefined;
    const actor = data.imported === true && !r.createdById ? 'Imported note' : by?.name;
    out.push({
      type: 'customer_report',
      date: r.createdAt.toISOString(),
      actor,
      icon: 'customer_report',
      description: `Note on the customer · ${customer}: ${text}`,
      // the note form's own fields (date, outcome, next step ...), what the History line does not say
      facts: noteFacts(data),
      metadata: {
        recordId: r.id, recordKind: r.kind, leadId: r.customerLeadId, leadName: customer, customer, text,
        // written somewhere other than the customer page: a deal's follow-up report, an import
        recordOrigin: data[REPORT_KEY] ? 'follow_up_report' : data.imported === true ? 'import' : null,
        via: ctx.agencyLeadIds.has(r.customerLeadId) ? 'lead' : 'deal',
        dealId: deal?.id ?? null, project: clean(deal?.projectName) || null, unit: clean(deal?.unit) || null,
        authorUserId: r.createdById ?? null,
      },
    });
  }
  return out;
}

// ── Phone calls ────────────────────────────────────────────────────────────────

export interface PhoneCallRow {
  id: string;
  leadId?: string | null;
  employeeId?: string | null;
  createdById?: string | null;
  direction?: string | null;
  status?: string | null;
  startedAt?: Date | null;
  createdAt: Date;
  durationSec?: number | null;
  summary?: string | null;
  followUp?: string | null;
  contactName?: string | null;
}

/** "Call out, 3 min", "Call in", "Missed call". */
export function phoneCallTitle(c: Pick<PhoneCallRow, 'direction' | 'status' | 'durationSec'>): string {
  if (c.status === 'missed' || c.status === 'failed') return c.direction === 'inbound' ? 'Missed call in' : 'Call out, not answered';
  const mins = c.durationSec ? `, ${Math.max(1, Math.round(c.durationSec / 60))} min` : '';
  return `${c.direction === 'inbound' ? 'Call in' : 'Call out'}${mins}`;
}

/** A phone call with the agency or one of its customers, dated when it was made (else when it reached us). */
export function phoneCallEvents(rows: readonly PhoneCallRow[], ctx: { leadNames: ReadonlyMap<string, string>; people: People }): ExtraEvent[] {
  return rows.map((c) => {
    const emp = c.employeeId ? ctx.people.employees.get(c.employeeId) : undefined;
    const user = !emp && c.createdById ? ctx.people.users.get(c.createdById) : undefined;
    const leadName = c.leadId ? ctx.leadNames.get(c.leadId) ?? null : null;
    const title = phoneCallTitle(c);
    const summary = clean(c.summary) || null;
    return {
      type: 'phone_call',
      date: (c.startedAt ?? c.createdAt).toISOString(),
      actor: emp?.name ?? user?.name,
      icon: 'phone_call',
      description: [title, clean(c.contactName) || leadName, summary].filter(Boolean).join(' · '),
      metadata: {
        callId: c.id, title, direction: c.direction ?? null, status: c.status ?? null, durationSec: c.durationSec ?? null,
        summary, followUp: clean(c.followUp) || null, contactName: clean(c.contactName) || null,
        leadId: c.leadId ?? null, customer: leadName,
        authorEmployeeId: emp?.id ?? null, authorUserId: emp?.userId ?? user?.id ?? null,
      },
    };
  });
}

// ── Notes on the agency ────────────────────────────────────────────────────────

export interface AgencyNoteRow { id: string; body: string; createdById?: string | null; createdByName?: string | null; createdAt: Date }

/** The red note on the agency's page, with what it says - History only named that "a note was added". */
export function agencyNoteEvents(rows: readonly AgencyNoteRow[], people: People): ExtraEvent[] {
  return rows.flatMap((n) => {
    const text = clean(n.body);
    if (!text) return [];
    const by = n.createdById ? people.users.get(n.createdById) : undefined;
    return [{
      type: 'agency_note',
      date: n.createdAt.toISOString(),
      actor: clean(n.createdByName) || by?.name,
      icon: 'agency_note',
      description: `Note: ${text}`,
      metadata: { noteId: n.id, text, authorUserId: n.createdById ?? null },
    }];
  });
}

// ── Follow-ups on the agency's deals ──────────────────────────────────────────

export interface DealFollowUpRow { id: string; bookingId: string; withWhom: string; channel?: string | null; note: string; byId: string; createdAt: Date }

export function dealFollowUpEvents(rows: readonly DealFollowUpRow[], ctx: { deals: ReadonlyMap<string, DealRef>; people: People }): ExtraEvent[] {
  return rows.flatMap((f) => {
    const note = clean(f.note);
    if (!note) return [];
    const deal = ctx.deals.get(f.bookingId);
    const by = ctx.people.users.get(f.byId);
    const title = followUpTitle(f);
    const customer = clean(deal?.customerName) || null;
    return [{
      type: 'deal_followup',
      date: f.createdAt.toISOString(),
      actor: by?.name,
      icon: 'deal_followup',
      description: [title, customer, note].filter(Boolean).join(' · '),
      metadata: {
        followUpId: f.id, dealId: f.bookingId, title, withWhom: f.withWhom, channel: f.channel ?? null, note,
        customer, project: clean(deal?.projectName) || null, unit: clean(deal?.unit) || null, authorUserId: f.byId,
      },
    }];
  });
}

// ── Matrix ticks ──────────────────────────────────────────────────────────────

/** The Matrix legend (agency-matrix.service ACTIVITY_META), the letters people read on the grid. */
export const MATRIX_LETTER: Readonly<Record<string, { code: string; label: string }>> = {
  plan: { code: 'P', label: 'Plan' },
  call: { code: 'C', label: 'Call' },
  line: { code: 'L', label: 'LINE' },
  visit: { code: 'V', label: 'Visit Agency' },
  visit_us: { code: 'U', label: 'Visit Us' },
  bring_customer: { code: 'B', label: 'Bring Customer' },
  event: { code: 'E', label: 'Event' },
  other: { code: 'O', label: 'Other' },
};

/** L and E ticks never become plans: the tick is the only record that it happened. */
export const TICKS_WITHOUT_PLAN = ['line', 'event'];

export interface MatrixMarkRow {
  id: string;
  employeeId: string;
  date: Date;
  activityType: string;
  status: string;
  note?: string | null;
  purpose?: string | null;
  customerName?: string | null;
  reason?: string | null;
}

/** What a person wrote on the tick: the appointment's own mark and the system tags are not words. */
export function markWords(m: Pick<MatrixMarkRow, 'note'>): string {
  const note = clean(m.note);
  return note === APPOINTMENT_MARK_NOTE ? '' : withoutSystemTags(note);
}

/**
 * Which ticks the history shows. Every other tick (V, C, P, U, B, O) makes a plan, which is already
 * there; showing it again would list the same work twice. So: every L and E tick, and any other tick
 * only for what a person wrote on it - its note, purpose, customer or reason, which the plan does not
 * carry onto the history.
 */
export function markShown(m: MatrixMarkRow): boolean {
  if (TICKS_WITHOUT_PLAN.includes(m.activityType)) return true;
  return !!(markWords(m) || clean(m.purpose) || clean(m.customerName) || clean(m.reason));
}

export function matrixMarkEvents(rows: readonly MatrixMarkRow[], people: People): ExtraEvent[] {
  return rows.filter(markShown).map((m) => {
    const letter = MATRIX_LETTER[m.activityType] ?? { code: '?', label: m.activityType };
    const emp = people.employees.get(m.employeeId);
    const note = markWords(m) || null;
    return {
      type: 'matrix',
      date: m.date.toISOString(),
      actor: emp?.name,
      icon: 'matrix',
      description: [`Matrix ${letter.code} · ${letter.label}`, m.status, note].filter(Boolean).join(' · '),
      metadata: {
        markId: m.id, markType: m.activityType, letter: letter.code, markLabel: letter.label, status: m.status, note,
        purpose: clean(m.purpose) || null, customer: clean(m.customerName) || null, reason: clean(m.reason) || null,
        authorEmployeeId: m.employeeId, authorUserId: emp?.userId ?? null,
      },
    };
  });
}

/** Rows by id, the first kept - for two reads (past and ahead) that can return the same row. */
export function uniqueById<T extends { id: string }>(...lists: readonly (readonly T[])[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const list of lists) for (const r of list) if (!seen.has(r.id)) { seen.add(r.id); out.push(r); }
  return out;
}

/**
 * Is this deal in the viewer's sight (owner, 2026-12-10; common/customer-sight.ts)? When its customer
 * is (`seenLeadIds`, already read by `leadInSight`), or when they are on it - its sale, closer or
 * creator, themselves or, for a team's leader, a member. A deal with no customer is theirs only so.
 */
export function dealInSight(
  sight: Sight,
  deal: { leadId?: string | null; saleId?: string | null; closerId?: string | null; createdById?: string | null },
  seenLeadIds: ReadonlySet<string>,
): boolean {
  if (sight.all) return true;
  if (deal.leadId && seenLeadIds.has(deal.leadId)) return true;
  return [deal.saleId, deal.closerId, deal.createdById].some((id) => !!id && sight.userIds.includes(id));
}
