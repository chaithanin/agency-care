import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { BookingWebhookService } from '../../src/integrations/booking/booking-webhook.service';

/**
 * An unmatched booking event is a unit sold that no agency was credited for — and the server never
 * said so out loud.
 *
 * `announceUnmatched` runs at 08:40 Bangkok and reported only to the bell: it computed the summary,
 * notified the admins in-app, and left no trace on the server. So the question "is any unit sold
 * with nobody credited for it?" could only be answered by signing in as an admin and opening
 * /booking-events.
 *
 * And `BookingWebhookService` wrote NOTHING for thirty days — its only other log lines are a
 * per-event failure and a score-recalc warning — which is indistinguishable from a clean queue.
 * This is the one queue in the product where the consequence is money: an unmatched event is absent
 * from an agency's sales figures and from its score, silently, until somebody fixes the name.
 *
 * Both branches log, and that is the point. If the quiet day were silent, the absence of a line
 * would mean either "nothing parked" or "the job did not run", which is the ambiguity that made
 * ComplianceReminderService take 32 days to understand.
 */

type Queue = { unmatched: number; failed: number; received: number };

function svc(q: Queue, admins = 2) {
  const logs: string[] = [];
  const sent: string[] = [];
  const prisma = {
    bookingEvent: {
      groupBy: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    user: {
      findMany: jest.fn().mockResolvedValue(Array.from({ length: admins }, (_, i) => ({ id: `admin-${i + 1}` }))),
    },
  };
  const notify = {
    createInAppFor: jest.fn(async (_k: string, uid: string) => { sent.push(uid); return null; }),
  };
  // (prisma, agencyScore, config, notify), then the three that agency activity brought on 2026-12-21
  // (discounts, activity, realtime). My first guess, when there were four, had seven in the
  // wrong order, so `this.notify` was a different object and the "admin(s) told" assertion caught it.
  const s = new BookingWebhookService(
    prisma as never, {} as never, { get: () => 'secret' } as never, notify as never,
    {} as never, {} as never, { emitChange: () => undefined } as never,
  );
  // summary() reads the database; the shape it returns is what this method branches on.
  jest.spyOn(s, 'summary').mockResolvedValue(q as never);
  jest.spyOn(Logger.prototype, 'log').mockImplementation((m: unknown) => { logs.push(String(m)); });
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  return { s, logs, sent };
}

afterEach(() => jest.restoreAllMocks());

describe('a parked sale is reported on the server, not only to the bell', () => {
  it('the counts appear in the log', async () => {
    const { s, logs } = svc({ unmatched: 3, failed: 1, received: 2 });
    await s.announceUnmatched();
    const line = logs.find((l) => l.includes('matched no agency')) as string;
    expect(line).toBeDefined();
    expect(line).toContain('3 matched no agency');
    expect(line).toContain('1 failed');
    expect(line).toContain('2 unfinished');
  });

  it('and so does who was told, so a silent notification gate is visible', async () => {
    const { s, logs, sent } = svc({ unmatched: 1, failed: 0, received: 0 }, 3);
    await s.announceUnmatched();
    expect(sent).toHaveLength(3);
    expect(logs.some((l) => l.includes('3 admin(s) told'))).toBe(true);
  });
});

describe('THE QUIET DAY LOGS TOO', () => {
  it('an empty queue says so rather than saying nothing', async () => {
    // If this branch were silent, no line would mean either "nothing parked" or "the job never
    // ran" — the exact ambiguity that made ComplianceReminderService take 32 days to resolve.
    const { s, logs, sent } = svc({ unmatched: 0, failed: 0, received: 0 });
    const told = await s.announceUnmatched();
    expect(told).toBe(0);
    expect(sent).toEqual([]);
    expect(logs.some((l) => l.includes('nothing needs attention'))).toBe(true);
  });

  it('and it does not notify anybody on a quiet day', async () => {
    const { s, sent } = svc({ unmatched: 0, failed: 0, received: 0 });
    await s.announceUnmatched();
    expect(sent).toEqual([]);
  });
});

describe('every state that needs a person is counted', () => {
  it.each([
    ['unmatched only', { unmatched: 2, failed: 0, received: 0 }],
    ['failed only', { unmatched: 0, failed: 2, received: 0 }],
    ['received only', { unmatched: 0, failed: 0, received: 2 }],
  ])('%s still produces a report', async (_name, q) => {
    // NEEDS_ATTENTION is ['unmatched','failed','received'] in booking-events.rules.ts — a sale
    // stuck in any of them is a sale nobody is credited for.
    const { s, logs } = svc(q as Queue);
    await s.announceUnmatched();
    expect(logs.some((l) => l.includes('matched no agency'))).toBe(true);
    expect(logs.some((l) => l.includes('nothing needs attention'))).toBe(false);
  });
});
