import {
  attemptEvent, constructionRef, constructionReminder, crossedLow, prStatusEvent, recipients, refKey,
} from './emit.rules';

describe('recipients', () => {
  it('drops empties, duplicates and the actor', () => {
    expect(recipients(['u1', null, 'u2', 'u1', undefined, 'actor'], 'actor')).toEqual(['u1', 'u2']);
  });
  it('returns nobody when the actor is the only candidate', () => {
    expect(recipients(['actor'], 'actor')).toEqual([]);
  });
});

describe('refKey', () => {
  it('joins parts and keeps empty slots positional', () => {
    expect(refKey('c1', 'e1', null, 3)).toBe('c1:e1::3');
  });
});

describe('prStatusEvent', () => {
  it('raises submitted from draft or rejected', () => {
    expect(prStatusEvent('draft', 'submitted')).toBe('pr_submitted');
    expect(prStatusEvent('rejected', 'waiting_approval')).toBe('pr_submitted');
  });
  it('does not raise a second submission when it only moves to waiting_approval', () => {
    expect(prStatusEvent('submitted', 'waiting_approval')).toBeNull();
  });
  it('raises approved / rejected', () => {
    expect(prStatusEvent('waiting_approval', 'approved')).toBe('pr_approved');
    expect(prStatusEvent('submitted', 'rejected')).toBe('pr_rejected');
  });
  it('raises nothing for a no-op or other statuses', () => {
    expect(prStatusEvent('approved', 'approved')).toBeNull();
    expect(prStatusEvent('approved', 'purchasing')).toBeNull();
    expect(prStatusEvent('ordered', 'received')).toBeNull();
  });
});

describe('crossedLow', () => {
  it('fires only when crossing the reorder point downward', () => {
    expect(crossedLow(12, 10, 10)).toBe(true);
    expect(crossedLow(12, 3, 10)).toBe(true);
  });
  it('stays quiet once already low, when rising, or with no reorder point', () => {
    expect(crossedLow(9, 5, 10)).toBe(false);
    expect(crossedLow(5, 20, 10)).toBe(false);
    expect(crossedLow(5, 0, 0)).toBe(false);
  });
});

describe('constructionReminder', () => {
  const sched = { deadlineTime: '17:00', remindBeforeDays: 2, remindAfterDays: 1, isActive: true };
  // A due date is a @db.Date key; the times are Bangkok wall-clock (owner, 2026-11-19) - explicit,
  // so the cases mean the same on a UTC server and on a machine in Bangkok.
  const due = new Date(Date.UTC(2026, 8, 20)); // 20 Sep (key)
  const bkk = (y: number, m: number, d: number, h = 0, mi = 0) => new Date(Date.UTC(y, m, d, h - 7, mi));

  it('upcoming only inside the remind-before window', () => {
    expect(constructionReminder({ reviewStatus: 'pending', dueDate: due }, sched, bkk(2026, 8, 15, 9))).toBeNull();
    expect(constructionReminder({ reviewStatus: 'pending', dueDate: due }, sched, bkk(2026, 8, 18, 9))).toBe('construction_upcoming');
  });
  it('due on the day before the deadline', () => {
    expect(constructionReminder({ reviewStatus: 'pending', dueDate: due }, sched, bkk(2026, 8, 20, 9))).toBe('construction_due');
  });
  it('overdue once remind-after days have passed since the deadline', () => {
    expect(constructionReminder({ reviewStatus: 'pending', dueDate: due }, sched, bkk(2026, 8, 20, 18))).toBeNull();
    expect(constructionReminder({ reviewStatus: 'pending', dueDate: due }, sched, bkk(2026, 8, 21, 17, 30))).toBe('construction_overdue');
    expect(constructionReminder({ reviewStatus: 'pending', dueDate: due }, { ...sched, remindAfterDays: 0 }, bkk(2026, 8, 20, 18))).toBe('construction_overdue');
  });
  it('never reminds for a submitted/approved round or an inactive schedule', () => {
    expect(constructionReminder({ reviewStatus: 'submitted', dueDate: due }, sched, bkk(2026, 8, 25))).toBeNull();
    expect(constructionReminder({ reviewStatus: 'approved', dueDate: due }, sched, bkk(2026, 8, 20, 9))).toBeNull();
    expect(constructionReminder({ reviewStatus: 'pending', dueDate: due }, { ...sched, isActive: false }, bkk(2026, 8, 20, 9))).toBeNull();
  });
  it('a moved due date is a new occurrence', () => {
    expect(constructionRef('r1', new Date('2026-09-20T00:00:00Z'))).not.toBe(constructionRef('r1', new Date('2026-09-27T00:00:00Z')));
  });
});

describe('attemptEvent', () => {
  it('maps pass/fail', () => {
    expect(attemptEvent(true)).toBe('attempt_passed');
    expect(attemptEvent(false)).toBe('attempt_failed');
  });
});
