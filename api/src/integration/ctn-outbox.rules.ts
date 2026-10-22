/**
 * What the CTN delivery queue means, separately from how it is stored.
 *
 * The outbox already parked an event as `dead_letter` once it ran out of
 * attempts — the word in the code was "for an operator". There was no operator
 * view, no endpoint and no way to send one again, so an event that gave up sat
 * in the table permanently and nobody was told. These rules are the half that
 * was missing: what counts as stuck, what a retry may touch, and what to say.
 */

export type OutboxStatus = 'pending' | 'processed' | 'failed' | 'dead_letter';

/** Gave up. Nothing will move these without a person. */
export const STUCK: OutboxStatus = 'dead_letter';

/** Still being retried on backoff — not a problem, just not delivered yet. */
export const IN_FLIGHT: OutboxStatus[] = ['pending', 'failed'];

export interface QueueSummary {
  pending: number;
  failed: number;
  deadLetter: number;
  /** Nothing has given up. `failed` alone is a retry in progress, not a fault. */
  healthy: boolean;
  oldestStuckAt: string | null;
  lastError: string | null;
}

/** Folds the grouped counts into the shape the status endpoint answers with. */
export function summarise(
  counts: { status: string; count: number }[],
  oldest?: { createdAt: Date; lastError: string | null } | null,
): QueueSummary {
  const of = (s: OutboxStatus) => counts.find((c) => c.status === s)?.count ?? 0;
  const deadLetter = of('dead_letter');
  return {
    pending: of('pending'),
    failed: of('failed'),
    deadLetter,
    healthy: deadLetter === 0,
    oldestStuckAt: deadLetter > 0 && oldest ? oldest.createdAt.toISOString() : null,
    lastError: deadLetter > 0 && oldest ? oldest.lastError : null,
  };
}

/**
 * Which of the requested events a retry may actually move.
 *
 * Only a dead letter can be retried. A `pending` or `failed` row is already on
 * its backoff: resetting it would send an event early and, pressed repeatedly,
 * would hammer an endpoint that is merely slow. Asking for one is not an error
 * — it is simply left alone and reported as skipped.
 */
export function retryPlan(
  rows: { id: string; status: string }[],
): { retry: string[]; skipped: string[] } {
  const retry: string[] = [];
  const skipped: string[] = [];
  for (const r of rows) (r.status === STUCK ? retry : skipped).push(r.id);
  return { retry, skipped };
}

/**
 * A retried event starts over rather than resuming.
 *
 * Attempts go back to zero so the event gets the full ladder of retries again:
 * an operator presses this because something outside the queue changed — CTN
 * came back, a secret was fixed — and the attempt count from the old outage
 * says nothing about the new one.
 */
export const RETRY_PATCH = {
  status: 'pending' as const,
  attempts: 0,
  // lastError is deliberately kept: it is the record of why the event gave up,
  // and the next failure overwrites it anyway.
};

/**
 * What an operator is told when events give up.
 *
 * One message per sweep, not one per event: a CTN outage parks everything due
 * at once, and twenty identical alarms are how people learn to ignore an alarm.
 */
export function stuckNotice(count: number, reason: string): { title: string; body: string } {
  const what = count === 1 ? 'An agency change' : `${count} agency changes`;
  const verb = count === 1 ? 'has' : 'have';
  return {
    title: '⚠️ CTN delivery gave up',
    body: `${what} ${verb} stopped trying to reach CTN Booking — last error: ${reason}. They stay queued until someone retries them.`,
  };
}

/** Trims an error for display without losing which error it was. */
export function shortError(reason: string | null | undefined): string {
  const r = (reason ?? '').trim();
  if (!r) return 'no error recorded';
  return r.length > 180 ? `${r.slice(0, 177)}…` : r;
}
