/**
 * What a booking event's status means, separately from how it is stored.
 *
 * Booking (booking.chaithanin.com) tells us when a unit changes status, and a
 * sale moves the selling agency's figures: `totalUnitsSold`, `lastUnitsSold`,
 * `agencyScore`, `mainProjects`, `lastSaleDate`. When the agency name Booking
 * sent matches nobody here, the event is parked as `unmatched` and the sale is
 * credited to no agency at all. The server already had the whole repair path —
 * a status endpoint, a list, reprocess-one, reprocess-all — and nothing in
 * `web/src` ever called any of it. These rules are the half that was missing:
 * which events still need a person, and what to say about them.
 */

export type BookingEventStatus = 'received' | 'processed' | 'unmatched' | 'ignored' | 'failed';

/**
 * Events that still need a person. A sale sitting in one of these is a sale no
 * agency has been credited for.
 *
 * `received` belongs here: the row is written before it is processed, so an
 * event whose first processing attempt died halfway stays `received` forever —
 * Booking's retry finds the row already there and reports it as a duplicate.
 */
export const NEEDS_ATTENTION: BookingEventStatus[] = ['unmatched', 'failed', 'received'];

/** `ignored` is a status change with no sales impact — a decision, not a backlog. */
export const SETTLED: BookingEventStatus[] = ['processed', 'ignored'];

export interface BookingQueue {
  received: number;
  processed: number;
  unmatched: number;
  ignored: number;
  failed: number;
  /** unmatched + failed + received — how many sales are credited to nobody. */
  needsAttention: number;
  /** Nothing is waiting on a person. */
  healthy: boolean;
  lastReceivedAt: string | null;
  configured: boolean;
}

/** Folds the grouped counts into the shape the status endpoint answers with. */
export function summariseEvents(
  counts: Record<string, number>,
  opts: { lastReceivedAt?: Date | null; configured: boolean },
): BookingQueue {
  const of = (s: BookingEventStatus) => counts[s] ?? 0;
  const needsAttention = NEEDS_ATTENTION.reduce((n, s) => n + of(s), 0);
  return {
    received: of('received'),
    processed: of('processed'),
    unmatched: of('unmatched'),
    ignored: of('ignored'),
    failed: of('failed'),
    needsAttention,
    healthy: needsAttention === 0,
    lastReceivedAt: opts.lastReceivedAt ? opts.lastReceivedAt.toISOString() : null,
    configured: opts.configured,
  };
}

/**
 * What an operator is told, once a day rather than once an event.
 *
 * Booking sends one HTTP request per event, so announcing on the spot would mean
 * one alarm per unmatched sale — and a spelling difference in an agency name
 * produces a run of them. A daily count says the same thing once and keeps
 * saying it until somebody fixes the name, which is the actual remedy.
 */
export function unmatchedNotice(q: {
  unmatched: number;
  failed: number;
  received: number;
}): { title: string; body: string } | null {
  const total = q.unmatched + q.failed + q.received;
  if (total === 0) return null;
  const parts: string[] = [];
  if (q.unmatched) parts.push(`${q.unmatched} matched no agency`);
  if (q.failed) parts.push(`${q.failed} failed while updating`);
  if (q.received) parts.push(`${q.received} never finished processing`);
  return {
    title: '⚠️ Booking sales credited to nobody',
    body: `${total} booking event${total === 1 ? '' : 's'} from Booking ${total === 1 ? 'has' : 'have'} not reached an agency — ${parts.join(', ')}. Those units are in no agency's sales figures or score until the name is matched.`,
  };
}

/**
 * Whether a repair is worth attempting for this event.
 *
 * Reprocessing re-reads the agency register, so it only helps once something
 * there has changed. It is still harmless on a settled event — `process` returns
 * early for one already processed — but reporting it as skipped is honest about
 * having done nothing.
 */
export function reprocessPlan(
  rows: { id: string; status: string }[],
): { reprocess: string[]; skipped: string[] } {
  const reprocess: string[] = [];
  const skipped: string[] = [];
  for (const r of rows) {
    (NEEDS_ATTENTION.includes(r.status as BookingEventStatus) ? reprocess : skipped).push(r.id);
  }
  return { reprocess, skipped };
}

/** Trims a note for display without losing which problem it was. */
export function shortNote(note: string | null | undefined): string {
  const n = (note ?? '').trim();
  if (!n) return 'no reason recorded';
  return n.length > 180 ? `${n.slice(0, 177)}…` : n;
}

/**
 * The units an agency has sold, as Booking reported them (owner, 2026-11-26: "how many units they
 * sold for us"). Folded per room, oldest first, from the PROCESSED events only: a room whose last
 * sale-affecting event put it into the sold status counts; one sold and later reversed does not.
 * This is the same rule the webhook used to move `totalUnitsSold`, read back as rows.
 */
export interface SaleEventRow {
  id: string; project: string; roomCode: string; fromStatus: string; toStatus: string;
  occurredAt: Date; quota: string | null; price: unknown; saleName: string | null; bookingRef: string | null;
}
export function foldAgencySales(events: SaleEventRow[], saleStatus: string) {
  const byRoom = new Map<string, SaleEventRow>();
  for (const e of [...events].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())) {
    if (e.toStatus !== saleStatus && e.fromStatus !== saleStatus) continue;
    byRoom.set(`${e.project}\u0000${e.roomCode}`, e);
  }
  return [...byRoom.values()]
    .filter((e) => e.toStatus === saleStatus)
    .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())
    .map((e) => ({
      eventId: e.id,
      project: e.project,
      roomCode: e.roomCode,
      soldAt: e.occurredAt.toISOString(),
      quota: e.quota,
      price: e.price != null ? Number(String(e.price)) : null,
      saleName: e.saleName,
      bookingRef: e.bookingRef,
    }));
}
