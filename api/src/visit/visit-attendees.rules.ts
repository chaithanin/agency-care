/**
 * Who else was at a visit, and how a visit with several people is counted.
 *
 * THE RULE (owner, 5 October 2026, asked explicitly because it is the half that can go wrong):
 *
 *   A visit attended by two people is ONE visit that appears in TWO people's reports.
 *   It is never two visits.
 *
 * So there are two different questions and they have different answers:
 *
 *   "What did Anna do this month?"      -> visits she owns + visits she attended.
 *   "How many visits did the company    -> count each PLAN once, however many people were there.
 *    make this month?"
 *
 * Answering the second by adding up the first doubles every total, and the figure would look
 * plausible — which is exactly why it is written down here rather than left implicit in a query.
 */

export interface AttendeeRow {
  employeeId: string;
  role?: string | null;
}

/** The maximum people recorded on one visit besides its owner. A guard against a paste, not a rule. */
export const MAX_ATTENDEES = 20;

/**
 * Clean a submitted list: drop blanks, drop the plan's own salesperson (they are the owner, not an
 * attendee), and drop repeats. Order is kept so the first mention of someone wins their role.
 */
export function normaliseAttendees(rows: AttendeeRow[] | undefined, ownerEmployeeId: string): AttendeeRow[] {
  const seen = new Set<string>([ownerEmployeeId]);
  const out: AttendeeRow[] = [];
  for (const r of rows ?? []) {
    const id = (r?.employeeId ?? '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ employeeId: id, role: (r.role ?? '').trim() || null });
  }
  return out;
}

export function attendeeCountError(rows: AttendeeRow[]): string | null {
  return rows.length > MAX_ATTENDEES ? `Up to ${MAX_ATTENDEES} other people on one visit` : null;
}

/**
 * Everyone a visit should appear in the report of: its salesperson, plus whoever else attended.
 * The owner is always first, and is never listed twice.
 */
export function reportsFor(ownerEmployeeId: string, attendees: AttendeeRow[]): string[] {
  return [ownerEmployeeId, ...normaliseAttendees(attendees, ownerEmployeeId).map((a) => a.employeeId)];
}

/**
 * The company's figure: one per plan, no matter how many people were there.
 *
 * Takes whatever rows a per-person query produced — which legitimately contains the same plan more
 * than once, once for each person it belongs to — and counts the distinct plans.
 */
export function countVisitsOnce(rows: { visitPlanId: string }[]): number {
  return new Set(rows.map((r) => r.visitPlanId)).size;
}

/**
 * Whether this person's report should show the visit. True for the salesperson who owns it and for
 * anyone recorded as having attended; false for everybody else.
 */
export function appearsInReportOf(
  employeeId: string,
  plan: { employeeId: string; attendees?: { employeeId: string }[] },
): boolean {
  if (plan.employeeId === employeeId) return true;
  return (plan.attendees ?? []).some((a) => a.employeeId === employeeId);
}
