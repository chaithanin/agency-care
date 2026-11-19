/**
 * Complaints, on the help request that already carries them
 * (owner, 2026-10-19: "map ของเดิม แล้วทำ Phase 2" — FRS FR-04 and FR-07).
 *
 * ── Why there is no complaint table ─────────────────────────────────────────
 *
 * `HelpRequest` already has `complaint` as one of its twelve categories, four priorities, an SLA
 * with its own cron, assignment, an event trail per request and the notification plumbing. A
 * second table would have split one story across two places: a complaint raised as a help request
 * last month and one raised in a new module this month would not appear in the same list.
 *
 * So this file adds only what a complaint has that a request for help does not:
 *
 *   · WHICH PARTY it is about — using the ids the request already holds, not a new one;
 *   · WHEN THE INCIDENT happened, which is not when it was reported;
 *   · THE OUTCOME, which is the thing the FRS is most insistent about: what a seller reported and
 *     what a manager found are different facts, and an allegation must never quietly become a
 *     finding. So the outcome is its own field, set only by a manager, recorded with who and when,
 *     and absent until somebody decides.
 */

import { businessDay } from '../common/day-range';

/** Which of the request's existing links is the party being complained about. */
export const COMPLAINT_SUBJECTS = ['customer', 'agency'] as const;
export type ComplaintSubject = (typeof COMPLAINT_SUBJECTS)[number];

export function isComplaintSubject(v: unknown): v is ComplaintSubject {
  return typeof v === 'string' && (COMPLAINT_SUBJECTS as readonly string[]).includes(v);
}

/**
 * A manager's finding (FR-07).
 *
 * `inconclusive` exists on purpose. Without it, a case nobody could prove either way gets filed as
 * unsubstantiated, which reads as "the seller was wrong" — and that is how people stop reporting.
 */
export const COMPLAINT_OUTCOMES = ['substantiated', 'unsubstantiated', 'inconclusive'] as const;
export type ComplaintOutcome = (typeof COMPLAINT_OUTCOMES)[number];

export function isComplaintOutcome(v: unknown): v is ComplaintOutcome {
  return typeof v === 'string' && (COMPLAINT_OUTCOMES as readonly string[]).includes(v);
}

export const OUTCOME_LABEL: Record<ComplaintOutcome, string> = {
  substantiated: 'Substantiated — the facts bear it out',
  unsubstantiated: 'Unsubstantiated — the facts do not bear it out',
  inconclusive: 'Inconclusive — not provable either way',
};

/** Who may record a finding. A finding is not a reply, so the handler role is not enough. */
export const OUTCOME_ROLES = ['manager', 'admin', 'super_admin'] as const;

export function canSetOutcome(role: string | null | undefined): boolean {
  return !!role && (OUTCOME_ROLES as readonly string[]).includes(role);
}

/**
 * The FRS names five complaint statuses; the help request has had seven since before this module
 * existed, and the owner chose to MAP rather than add (2026-10-19) — adding would have changed the
 * meaning of tickets that are open right now.
 *
 * The map is written here once so the page, the manuals and the tests cannot drift apart:
 *
 *   FRS                      → stored status
 *   Submitted                → pending
 *   Under Review             → accepted, in_progress
 *   Need More Information    → waiting
 *   Reviewed                 → an OUTCOME has been recorded (not a status of its own)
 *   Resolved / Closed        → completed
 *
 * "Reviewed" being an outcome rather than a status is the honest part of the mapping: deciding what
 * happened and finishing the work are two different events, and a complaint can be decided while
 * the action it calls for is still in progress.
 */
export const FRS_STATUS_MAP: { frs: string; stored: readonly string[]; note?: string }[] = [
  { frs: 'Submitted', stored: ['pending'] },
  { frs: 'Under Review', stored: ['accepted', 'in_progress'] },
  { frs: 'Need More Information', stored: ['waiting'] },
  { frs: 'Reviewed', stored: [], note: 'an outcome has been recorded; the status may be anything but cancelled or rejected' },
  { frs: 'Resolved / Closed', stored: ['completed'] },
];

/** The statuses a complaint can no longer be worked on from. */
export const CLOSED_STATUSES = ['completed', 'cancelled', 'rejected'] as const;

/** The statuses that mean nobody will decide this one — an outcome on them would be a fiction. */
export const ABANDONED_STATUSES = ['cancelled', 'rejected'] as const;

/** What the page shows for a complaint, in the FRS's own words. */
export function complaintStage(status: string, outcome?: string | null): string {
  if (status === 'cancelled') return 'Cancelled';
  if (status === 'rejected') return 'Rejected';
  if (status === 'completed') return outcome ? 'Reviewed · Closed' : 'Closed';
  if (outcome) return 'Reviewed · action in progress';
  const row = FRS_STATUS_MAP.find((m) => m.stored.includes(status));
  return row?.frs ?? status;
}

export interface ComplaintInput {
  category?: unknown;
  complaintSubject?: unknown;
  agencyId?: unknown;
  customerLeadId?: unknown;
  incidentDate?: unknown;
}

/**
 * What stops a COMPLAINT being raised. Nothing here applies to any other kind of help request —
 * a request for closing assistance has no subject and no incident date.
 *
 * The party is named by saying which of the request's existing ids is the subject, so there is no
 * second id to keep in step and no way for the two to disagree.
 */
export function complaintCreateError(dto: ComplaintInput): string | null {
  if (dto.category !== 'complaint') return null;
  if (!isComplaintSubject(dto.complaintSubject)) {
    return 'Say whether the complaint is about a customer or an agency';
  }
  const id = dto.complaintSubject === 'agency' ? dto.agencyId : dto.customerLeadId;
  if (typeof id !== 'string' || !id.trim()) {
    return dto.complaintSubject === 'agency'
      ? 'Choose the agency the complaint is about'
      : 'Choose the customer the complaint is about';
  }
  if (!dto.incidentDate || typeof dto.incidentDate !== 'string') {
    return 'When did it happen? The incident date is not the date you are reporting it';
  }
  const when = new Date(dto.incidentDate);
  if (Number.isNaN(when.getTime())) return 'The incident date is not a date';
  // Tomorrow's incident cannot be reported today; the day itself is allowed, which is the common case.
  // "Today" is Bangkok's (owner, 2026-11-19). The date arrives as yyyy-mm-dd and is stored at UTC
  // midnight, so it is compared as a date key: with the UTC day, an incident reported before 07:00
  // on the day it happened was refused as being in the future.
  const endOfToday = new Date(businessDay().dateKey.getTime() + 86_400_000 - 1);
  if (when.getTime() > endOfToday.getTime()) return 'The incident date cannot be in the future';
  return null;
}

/** What stops a finding being recorded (FR-07). */
export function outcomeError(
  role: string | null | undefined,
  current: { category: string; status: string },
  outcome: unknown,
): string | null {
  if (!canSetOutcome(role)) {
    return 'Only a manager, administrator or super admin can record the outcome of a complaint';
  }
  if (current.category !== 'complaint') return 'Only a complaint has an outcome';
  if (!isComplaintOutcome(outcome)) {
    return 'The outcome is substantiated, unsubstantiated or inconclusive';
  }
  if ((ABANDONED_STATUSES as readonly string[]).includes(current.status)) {
    return `This complaint was ${current.status} and will not be decided`;
  }
  return null;
}
