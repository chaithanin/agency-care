import {
  summariseEvents, reprocessPlan, unmatchedNotice, shortNote, NEEDS_ATTENTION,
} from './booking-events.rules';

/**
 * Booking reports every unit sale, and the selling agency's units, recent sales, score, projects
 * and last sale date all follow from it. When the agency name Booking sends matches nobody in our
 * register the event is parked as `unmatched` — the unit is sold and no agency is credited for it.
 *
 * The server already had the whole repair path: status, list, reprocess-one, reprocess-all. Nothing
 * in `web/src` called any of it, so an uncredited sale showed up nowhere at all.
 */

describe('what the booking queue is saying', () => {
  it('counts a sale that reached no agency as needing a person', () => {
    const q = summariseEvents({ processed: 10, unmatched: 2 }, { configured: true });
    expect(q.needsAttention).toBe(2);
    expect(q.healthy).toBe(false);
  });

  it('is healthy when everything is either credited or has no sales impact', () => {
    // `ignored` is a decision already made — a hold expiring moves nobody's figures
    const q = summariseEvents({ processed: 40, ignored: 120 }, { configured: true });
    expect(q.healthy).toBe(true);
    expect(q.needsAttention).toBe(0);
  });

  it('counts an event that never finished processing', () => {
    // the row is written before it is processed; a half-done attempt leaves it `received`, and
    // Booking's own retry finds the row already there and calls it a duplicate
    expect(NEEDS_ATTENTION).toContain('received');
    const q = summariseEvents({ received: 1, processed: 5 }, { configured: true });
    expect(q.needsAttention).toBe(1);
  });

  it('counts a status it has never seen as zero rather than undefined', () => {
    const q = summariseEvents({}, { configured: false });
    expect([q.processed, q.unmatched, q.failed, q.received, q.ignored]).toEqual([0, 0, 0, 0, 0]);
  });

  it('carries whether the connection is configured, so an empty list can be explained', () => {
    expect(summariseEvents({}, { configured: false }).configured).toBe(false);
  });

  it('reports the last arrival as an ISO string', () => {
    const at = new Date('2026-10-20T04:00:00Z');
    expect(summariseEvents({}, { configured: true, lastReceivedAt: at }).lastReceivedAt)
      .toBe(at.toISOString());
  });
});

describe('what a reprocess is allowed to touch', () => {
  it('moves the events that are waiting on a person', () => {
    const plan = reprocessPlan([
      { id: 'a', status: 'unmatched' },
      { id: 'b', status: 'failed' },
      { id: 'c', status: 'received' },
    ]);
    expect(plan.reprocess).toEqual(['a', 'b', 'c']);
  });

  it('leaves a settled event alone and says so', () => {
    const plan = reprocessPlan([
      { id: 'done', status: 'processed' },
      { id: 'moot', status: 'ignored' },
      { id: 'stuck', status: 'unmatched' },
    ]);
    expect(plan.reprocess).toEqual(['stuck']);
    expect(plan.skipped).toEqual(['done', 'moot']);
  });
});

describe('what an operator is told', () => {
  it('says nothing while every sale has an agency', () => {
    expect(unmatchedNotice({ unmatched: 0, failed: 0, received: 0 })).toBeNull();
  });

  it('leads with the consequence rather than the status name', () => {
    const n = unmatchedNotice({ unmatched: 2, failed: 0, received: 0 })!;
    expect(n.title).toContain('credited to nobody');
    expect(n.body).toMatch(/no agency's sales figures/);
    expect(n.body).not.toContain('unmatched');
  });

  it('separates the three reasons, because the remedy differs', () => {
    const n = unmatchedNotice({ unmatched: 2, failed: 1, received: 3 })!;
    expect(n.body).toContain('2 matched no agency');
    expect(n.body).toContain('1 failed while updating');
    expect(n.body).toContain('3 never finished processing');
    expect(n.body).toContain('6 booking events');
  });

  it('reads correctly for a single event', () => {
    const n = unmatchedNotice({ unmatched: 1, failed: 0, received: 0 })!;
    expect(n.body).toContain('1 booking event from Booking has');
    expect(n.body).not.toContain('events have');
  });

  it('leaves out a reason that has no events', () => {
    const n = unmatchedNotice({ unmatched: 1, failed: 0, received: 0 })!;
    expect(n.body).not.toContain('failed while updating');
    expect(n.body).not.toContain('never finished');
  });
});

describe('notes are shortened without becoming anonymous', () => {
  it('keeps a short note exactly', () => {
    expect(shortNote('no agency with code/name "ABC"')).toBe('no agency with code/name "ABC"');
  });

  it('says so when no reason was recorded', () => {
    expect(shortNote(null)).toBe('no reason recorded');
    expect(shortNote('  ')).toBe('no reason recorded');
  });

  it('trims a long one but keeps its beginning', () => {
    const out = shortNote(`could not update agency ${'x'.repeat(400)}`);
    expect(out.length).toBeLessThanOrEqual(180);
    expect(out.startsWith('could not update agency')).toBe(true);
  });
});
