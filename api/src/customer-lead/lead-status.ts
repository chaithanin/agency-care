/**
 * The statuses that mean a lead is no longer being worked. One list, read by the customer service
 * (closing a lead) and by Online Sale (who is still owed a first answer) — two copies once let a
 * closed lead keep raising reminders (review, 2026-11-27).
 */
export const CLOSED_LEAD_STATES = ['closed', 'ended', 'lost'] as const;

export function isClosedLeadStatus(status: string | null | undefined): boolean {
  return !!status && (CLOSED_LEAD_STATES as readonly string[]).includes(status);
}
