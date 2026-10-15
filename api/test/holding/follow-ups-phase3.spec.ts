/**
 * Holding follow-ups, phase 3 (spec sections 4, 5, 13).
 *
 * Most of the effort is on the sentence the spec itself singles out:
 *
 *   "The recurring two-day seller follow-up schedule must work alongside the three main closing
 *    follow-ups without creating duplicate tasks."
 *
 * and on what "complete" means, which the spec is equally explicit about: not a date passing, not a
 * task being ticked, but the seller writing what happened.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  CONTACT_METHODS, EXPIRY_WARN_DAYS, HOLDING_NOTIFICATION_KEYS,
  LOW_PROBABILITY, MISSED_BEFORE_ESCALATION, RECURRING_EVERY_DAYS,
  defaultClosingSchedule, escalationReason, isComplete, isContactMethod, isOverdue,
  planClosingFollowUps, recurringDays, scheduleError, shouldCreateRecurring, shouldWarnExpiry,
  type ExistingFollowUp,
} from '../../src/holding/follow-up.rules';
import { NOTIFICATIONS } from '../../src/notification-gate/registry';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const fu = (kind: 'closing' | 'recurring', dueDay: string, result?: string | null): ExistingFollowUp =>
  ({ kind, dueDay, result: result ?? null });

describe('the three closing follow-ups (section 4)', () => {
  it('a 7-day hold gets one the day after the start, one in the middle and one before the deadline', () => {
    const plan = planClosingFollowUps('2026-10-01', 7);
    expect(plan.map((f) => [f.no, f.dueDay])).toEqual([
      [1, '2026-10-02'], [2, '2026-10-05'], [3, '2026-10-07'],
    ]);
  });

  it('a 14-day hold spreads over its own length rather than using the 7-day days', () => {
    const plan = planClosingFollowUps('2026-10-01', 14);
    expect(plan.map((f) => f.dueDay)).toEqual(['2026-10-02', '2026-10-08', '2026-10-14']);
  });

  it('never schedules one past the deadline', () => {
    for (const days of [7, 14, 10, 21, 30]) {
      const plan = planClosingFollowUps('2026-10-01', days);
      const lastAllowed = new Date('2026-10-01T00:00:00Z');
      lastAllowed.setUTCDate(lastAllowed.getUTCDate() + days - 1);
      expect(plan[2].dueDay <= lastAllowed.toISOString().slice(0, 10)).toBe(true);
    }
  });

  it('works on a short hold without putting two on one day', () => {
    const plan = planClosingFollowUps('2026-10-01', 4);
    expect(new Set(plan.map((f) => f.dueDay)).size).toBe(3);
  });

  it('crosses a month end', () => {
    expect(planClosingFollowUps('2026-10-28', 7).map((f) => f.dueDay))
      .toEqual(['2026-10-29', '2026-11-01', '2026-11-03']);
  });
});

describe('a configured schedule (section 4: an administrator may set it)', () => {
  it('accepts days inside the period, in order', () => {
    expect(scheduleError({ offsets: [1, 3, 6] }, 7)).toBeNull();
  });

  it('refuses one that falls after the deadline, which would never happen', () => {
    expect(scheduleError({ offsets: [1, 3, 9] }, 7)).toContain('inside the holding period');
  });

  it('refuses days out of order, which would number them wrongly', () => {
    expect(scheduleError({ offsets: [3, 1, 6] }, 7)).toContain('in order');
  });

  it('refuses fractions and negatives', () => {
    expect(scheduleError({ offsets: [1, 2.5, 6] }, 7)).toContain('whole number');
    expect(scheduleError({ offsets: [-1, 2, 6] }, 7)).toContain('whole number');
  });

  it('plans nothing at all for a schedule it refuses, rather than something odd', () => {
    expect(planClosingFollowUps('2026-10-01', 7, { offsets: [1, 3, 99] })).toEqual([]);
  });

  it('the default is derived from the length, so no table of special cases is needed', () => {
    expect(defaultClosingSchedule(7).offsets).toEqual([1, 4, 6]);
    expect(defaultClosingSchedule(14).offsets).toEqual([1, 7, 13]);
  });
});

describe('THE rule: the two schedules do not duplicate each other (section 5)', () => {
  it('a recurring follow-up is not created on a day a closing one is due', () => {
    expect(shouldCreateRecurring({
      day: '2026-10-05', live: true, existing: [fu('closing', '2026-10-05')],
    })).toBe(false);
  });

  it('nor twice on the same day, however often the job runs', () => {
    expect(shouldCreateRecurring({
      day: '2026-10-03', live: true, existing: [fu('recurring', '2026-10-03')],
    })).toBe(false);
  });

  it('nor while an earlier one is still unanswered — stacking calls up is noise', () => {
    expect(shouldCreateRecurring({
      day: '2026-10-07', live: true, existing: [fu('recurring', '2026-10-03')],
    })).toBe(false);
  });

  it('but it IS created once the earlier one has an outcome', () => {
    expect(shouldCreateRecurring({
      day: '2026-10-07', live: true, existing: [fu('recurring', '2026-10-03', 'no answer')],
    })).toBe(true);
  });

  it('and never for a holding that is not live', () => {
    expect(shouldCreateRecurring({ day: '2026-10-07', live: false, existing: [] })).toBe(false);
  });

  it('a completed closing follow-up on that day still blocks it — the call was made', () => {
    expect(shouldCreateRecurring({
      day: '2026-10-05', live: true, existing: [fu('closing', '2026-10-05', 'spoke to them')],
    })).toBe(false);
  });

  it('the plan a caller can show matches what the scheduler will do', () => {
    // one rule, not two that drift: the closing days are removed from the recurring list here too
    const closing = planClosingFollowUps('2026-10-01', 14).map((f) => f.dueDay);
    const recurring = recurringDays('2026-10-01', 14);
    expect(recurring.some((d) => closing.includes(d))).toBe(false);
    expect(recurring.every((d) => d > '2026-10-01')).toBe(true);
  });

  it('the recurring days are every two days, inside the period', () => {
    expect(RECURRING_EVERY_DAYS).toBe(2);
    const days = recurringDays('2026-10-01', 7);
    for (const d of days) expect(d <= '2026-10-07').toBe(true);
    // The two-day slots on a 7-day hold are the 3rd, 5th and 7th; the closing follow-ups fall on
    // the 2nd, 5th and 7th, so TWO of the three slots yield and only the 3rd is left. On a short
    // hold the recurring schedule nearly disappears, which is the point of the rule: a seller gets
    // one task per conversation, not two.
    expect(days).toEqual(['2026-10-03']);
  });

  it('on a longer hold both schedules get room', () => {
    const closing = planClosingFollowUps('2026-10-01', 14).map((f) => f.dueDay);
    const recurring = recurringDays('2026-10-01', 14);
    expect(recurring.length).toBeGreaterThan(2);
    expect(recurring.some((d) => closing.includes(d))).toBe(false);
  });
});

describe('what "complete" means (section 4)', () => {
  it('an outcome written is complete', () => {
    expect(isComplete(fu('closing', '2026-10-02', 'spoke to the buyer'))).toBe(true);
  });

  it('a day in the past is not', () => {
    expect(isComplete(fu('closing', '2026-01-01'))).toBe(false);
  });

  it('whitespace is not an outcome', () => {
    expect(isComplete(fu('closing', '2026-10-02', '   '))).toBe(false);
  });

  it('so overdue means the day passed with nothing written', () => {
    expect(isOverdue(fu('closing', '2026-10-02'), '2026-10-05')).toBe(true);
    expect(isOverdue(fu('closing', '2026-10-02', 'done'), '2026-10-05')).toBe(false);
    expect(isOverdue(fu('closing', '2026-10-09'), '2026-10-05')).toBe(false);
  });

  it('the server requires it, and the form says so', () => {
    expect(SRC('holding', 'holding.service.ts'))
      .toContain('Record what happened before completing a follow-up');
    expect(WEB('components', 'HoldingFollowUps.tsx'))
      .toContain('a follow-up is not complete until this is written');
  });
});

describe('escalation (section 5)', () => {
  it('two missed follow-ups ask a manager to look', () => {
    const r = escalationReason({
      followUps: [fu('closing', '2026-10-02'), fu('recurring', '2026-10-03')],
      today: '2026-10-06',
    });
    expect(r).toContain('2 follow-ups');
  });

  it('one missed is not enough', () => {
    expect(escalationReason({ followUps: [fu('closing', '2026-10-02')], today: '2026-10-06' })).toBeNull();
    expect(MISSED_BEFORE_ESCALATION).toBe(2);
  });

  it('a low probability does too, which is a different problem from silence', () => {
    expect(escalationReason({ followUps: [], today: '2026-10-06', latestProbability: LOW_PROBABILITY }))
      .toContain('probability');
    expect(escalationReason({ followUps: [], today: '2026-10-06', latestProbability: 60 })).toBeNull();
  });

  it('an unknown probability is not treated as a low one', () => {
    expect(escalationReason({ followUps: [], today: '2026-10-06', latestProbability: null })).toBeNull();
    expect(escalationReason({ followUps: [], today: '2026-10-06' })).toBeNull();
  });
});

describe('the expiry warning (section 6)', () => {
  it('goes out 3 days and 1 day before, and not on the other days', () => {
    expect(EXPIRY_WARN_DAYS).toEqual([3, 1]);
    expect(shouldWarnExpiry(3)).toBe(true);
    expect(shouldWarnExpiry(1)).toBe(true);
    expect(shouldWarnExpiry(2)).toBe(false);
    expect(shouldWarnExpiry(0)).toBe(false); // the day itself is the "expiring today" card's job
    expect(shouldWarnExpiry(null)).toBe(false);
  });
});

describe('contact methods (section 4)', () => {
  it('are the five the spec lists', () => {
    expect([...CONTACT_METHODS]).toEqual(['phone', 'line', 'email', 'in_person', 'other']);
  });

  it('and anything else is refused', () => {
    expect(isContactMethod('phone')).toBe(true);
    expect(isContactMethod('telepathy')).toBe(false);
  });
});

describe('the notifications (section 13)', () => {
  const byKey = new Map(NOTIFICATIONS.map((n) => [n.key, n]));

  it('the six this phase emits are registered, so each has a switch', () => {
    for (const k of HOLDING_NOTIFICATION_KEYS) expect(byKey.get(k)).toBeDefined();
  });

  it('every registered holding key has an emitter — the rule that outlasts the phases', () => {
    // This replaced "the refund keys are not registered yet", which was true until phase 4 emitted
    // them and is the assertion that caught the transition. The durable rule is the one that made
    // it worth writing: a key in Settings that nothing can send is worse than an honest gap.
    const emitters = SRC('holding', 'holding.reminders.ts')
      + SRC('holding', 'holding.service.ts')
      + SRC('holding', 'refund.service.ts');
    for (const n of NOTIFICATIONS) {
      if (!n.key.startsWith('holding_')) continue;
      if (n.key === 'holding_assigned') continue; // emitted when assignment lands, phase 3b
      expect(emitters).toContain(`'${n.key}'`);
    }
  });

  it('every registered key is actually emitted by the reminder job or the service', () => {
    const emitters = SRC('holding', 'holding.reminders.ts') + SRC('holding', 'holding.service.ts');
    for (const k of HOLDING_NOTIFICATION_KEYS) {
      if (k === 'holding_assigned') continue; // emitted when assignment lands, phase 3b
      expect(emitters).toContain(`'${k}'`);
    }
  });

  it('the escalation goes to a manager, not a third nag at the seller', () => {
    const rem = SRC('holding', 'holding.reminders.ts');
    const i = rem.indexOf("'holding_escalation'");
    expect(rem.slice(Math.max(0, i - 400), i)).toContain('h.managerId');
  });
});

describe('the reminder job cannot send twice', () => {
  const rem = SRC('holding', 'holding.reminders.ts');

  it('every refId carries the day or the row, so a restart does not resend', () => {
    for (const ref of ['holding-fu-due:', 'holding-fu-overdue:', 'holding-expiring:', 'holding-expired:', 'holding-escalate:']) {
      expect(rem).toContain(ref);
    }
    expect(rem).toContain('${today}');
  });

  it('it only creates a recurring follow-up on a day the schedule names', () => {
    expect(rem).toContain('recurringDays(startDay, h.holdDays).includes(today)');
  });

  it('the database refuses a second row for the same day as well', () => {
    expect(SRC('prisma', 'prisma.service.ts'))
      .toContain('CREATE UNIQUE INDEX IF NOT EXISTS "holding_follow_ups_holding_kind_day_key"');
  });

  it('it honours the same kill switch as the other reminder jobs', () => {
    expect(rem).toContain('NOTIFICATION_OUTBOX_REMINDERS_DISABLED');
  });

  it('and is wrapped so a failure is logged with its name', () => {
    expect(rem).toContain('@CatchCron()');
  });
});
