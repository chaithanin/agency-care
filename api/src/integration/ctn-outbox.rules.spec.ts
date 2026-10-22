import { summarise, retryPlan, stuckNotice, shortError, RETRY_PATCH, STUCK } from './ctn-outbox.rules';

/**
 * The outbox parked an event as `dead_letter` "for an operator" since it was built. `dead_letter`
 * was written in exactly one place and read in none — no endpoint, no screen, no retry — so an
 * agency change that never reached CTN sat in the table permanently and nobody was told.
 */

describe('what the queue is saying', () => {
  it('is healthy while events are merely being retried', () => {
    // `failed` means "failed once, backing off" — a retry in progress is not a fault
    const q = summarise([{ status: 'pending', count: 3 }, { status: 'failed', count: 2 }]);
    expect(q.healthy).toBe(true);
    expect(q.failed).toBe(2);
    expect(q.deadLetter).toBe(0);
  });

  it('is not healthy as soon as one event gives up', () => {
    const q = summarise([{ status: 'dead_letter', count: 1 }]);
    expect(q.healthy).toBe(false);
  });

  it('carries the oldest stuck event and why it stopped', () => {
    const at = new Date('2026-10-01T03:00:00Z');
    const q = summarise(
      [{ status: 'dead_letter', count: 4 }],
      { createdAt: at, lastError: 'HTTP 404' },
    );
    expect(q.oldestStuckAt).toBe(at.toISOString());
    expect(q.lastError).toBe('HTTP 404');
  });

  it('does not report an age or an error when nothing is stuck', () => {
    // a leftover row from a queue that has since drained would otherwise read as a live fault
    const q = summarise(
      [{ status: 'processed', count: 9 }],
      { createdAt: new Date(), lastError: 'HTTP 500' },
    );
    expect(q.oldestStuckAt).toBeNull();
    expect(q.lastError).toBeNull();
  });

  it('counts a status it has never seen as zero rather than undefined', () => {
    const q = summarise([]);
    expect([q.pending, q.failed, q.deadLetter]).toEqual([0, 0, 0]);
  });
});

describe('what a retry is allowed to touch', () => {
  it('moves the events that gave up', () => {
    const plan = retryPlan([{ id: 'a', status: STUCK }, { id: 'b', status: STUCK }]);
    expect(plan.retry).toEqual(['a', 'b']);
  });

  it('leaves an event that is still on its backoff alone', () => {
    // resetting a `failed` row would send it early, and pressing the button repeatedly would
    // hammer an endpoint that is only slow
    const plan = retryPlan([
      { id: 'stuck', status: 'dead_letter' },
      { id: 'backoff', status: 'failed' },
      { id: 'waiting', status: 'pending' },
      { id: 'done', status: 'processed' },
    ]);
    expect(plan.retry).toEqual(['stuck']);
    expect(plan.skipped).toEqual(['backoff', 'waiting', 'done']);
  });

  it('starts the attempt ladder over rather than resuming it', () => {
    // somebody presses retry because something outside the queue changed — CTN came back, a
    // secret was fixed — and the old outage's attempt count says nothing about the new one
    expect(RETRY_PATCH.attempts).toBe(0);
    expect(RETRY_PATCH.status).toBe('pending');
  });

  it('keeps the error that killed it', () => {
    expect(Object.keys(RETRY_PATCH)).not.toContain('lastError');
  });
});

describe('what an operator is told', () => {
  it('counts the events rather than naming one', () => {
    expect(stuckNotice(3, 'HTTP 404').body).toContain('3 agency changes');
  });

  it('reads correctly for a single event', () => {
    const n = stuckNotice(1, 'HTTP 404');
    expect(n.body).toContain('An agency change has');
    expect(n.body).not.toContain('changes have');
  });

  it('names the error, because the remedy depends on which one it is', () => {
    expect(stuckNotice(2, 'HTTP 401').body).toContain('HTTP 401');
  });

  it('says the events are still queued, not lost', () => {
    expect(stuckNotice(2, 'x').body).toMatch(/stay queued/);
  });
});

describe('errors are shortened without becoming anonymous', () => {
  it('keeps a short error exactly', () => {
    expect(shortError('HTTP 500')).toBe('HTTP 500');
  });

  it('says so when there was no error recorded', () => {
    expect(shortError(null)).toBe('no error recorded');
    expect(shortError('   ')).toBe('no error recorded');
  });

  it('trims a long one but keeps its beginning', () => {
    const long = `connect ETIMEDOUT ${'x'.repeat(400)}`;
    const out = shortError(long);
    expect(out.length).toBeLessThanOrEqual(180);
    expect(out.startsWith('connect ETIMEDOUT')).toBe(true);
  });
});
