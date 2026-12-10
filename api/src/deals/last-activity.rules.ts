/**
 * When somebody last did something on a deal (owner, 2026-12-10, 58.jpg and 62.jpg: "show the last
 * activity date", "sort by the most recently updated ... x hours / days ago"). Pure: the dates are
 * read by last-activity.ts.
 *
 * Not `bookings.updated_at`. Prisma bumps it on every write, and the hourly reminder writes
 * `incomplete_since` on deals with a blank field (notifications/reminder.service.ts) - so sorting by
 * it reshuffled the board every hour with nobody having touched a card, and "updated 1 hour ago"
 * would have been true of deals nobody had opened in weeks. What counts is what a person did: an edit
 * of the deal or its customer, a stage move, a report, a note or file, a visit, a call, a holding
 * follow-up. A deal nobody has touched since it was made reads its "Added" date.
 */
export const ACTIVITY_KINDS = ['edit', 'customer', 'record', 'visit', 'conversation', 'call', 'follow_up', 'stage', 'hold', 'added'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** What the card says the last thing was. */
export const ACTIVITY_LABEL: Record<ActivityKind, string> = {
  edit: 'Deal edited',
  customer: 'Customer updated',
  record: 'Note or file added',
  visit: 'Visit reported',
  conversation: 'Conversation reported',
  call: 'Call',
  follow_up: 'Holding follow-up',
  stage: 'Stage moved',
  hold: 'Hold note',
  added: 'Added',
};

export interface LastActivity { at: Date; kind: ActivityKind; label: string }

/** The latest of the candidates; null when none has a date. Ties keep the first named. */
export function latestActivity(candidates: { at: Date | null | undefined; kind: ActivityKind }[]): LastActivity | null {
  let best: { at: Date; kind: ActivityKind } | null = null;
  for (const c of candidates) {
    if (!c.at || Number.isNaN(c.at.getTime())) continue;
    if (!best || c.at.getTime() > best.at.getTime()) best = { at: c.at, kind: c.kind };
  }
  return best ? { ...best, label: ACTIVITY_LABEL[best.kind] } : null;
}

/**
 * Newest activity first, for `Array.prototype.sort` (which keeps the order of equals): two cards worked
 * on at the same moment keep the order they were read in, the deal's last change first.
 */
export function byLastActivity<T extends { lastActivity?: { at: Date } | null }>(a: T, b: T): number {
  const at = (x: T) => x.lastActivity?.at.getTime() ?? -Infinity;
  const d = at(b) - at(a);
  return Number.isNaN(d) ? 0 : d;
}
