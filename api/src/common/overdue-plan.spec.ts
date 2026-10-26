import { overdueDays, isPlanOverdue, isPlanSettled, overdueLabel, SETTLED_PLAN_STATUS } from './overdue-plan';

/**
 * Reported 2026-10-26: the Visit Plans table shows a Status chip and nothing else, so a plan two
 * days late and one from June both read "Pending". "How long the plan is already overdue — it is
 * not showing."
 *
 * The tile above that table says "Overdue Follow-up: 1272" over a list of 28 plans, because it
 * counts customer LEADS whose `nextFollowUpAt` has passed — not plans at all. It keeps counting
 * what it always counted, under a name that says so, and the plans get a count of their own from
 * the rule below, so the number above the table and the rows inside it mean the same thing.
 */

const on = (d: string) => new Date(`${d}T07:00:00.000Z`);

describe('how late a plan is', () => {
  it('today is not late', () => {
    expect(overdueDays({ planDate: '2026-10-26', status: 'pending' }, on('2026-10-26'))).toBe(0);
  });

  it('nor is a plan for a future day', () => {
    expect(overdueDays({ planDate: '2026-10-28', status: 'pending' }, on('2026-10-26'))).toBe(0);
  });

  it('yesterday is one day', () => {
    expect(overdueDays({ planDate: '2026-10-25', status: 'pending' }, on('2026-10-26'))).toBe(1);
  });

  it('counts whole calendar days, with no time of day to drift on', () => {
    // plan_date is a DATE column; comparing instants would make a plan late or not depending on
    // what time somebody opened the page
    expect(overdueDays({ planDate: '2026-06-01', status: 'pending' }, on('2026-10-26'))).toBe(147);
    expect(overdueDays({ planDate: new Date('2026-10-25T23:59:00Z'), status: 'pending' }, on('2026-10-26'))).toBe(1);
  });

  it('reads a Date or an ISO string the same way', () => {
    const a = overdueDays({ planDate: new Date('2026-10-20T00:00:00Z'), status: 'pending' }, on('2026-10-26'));
    const b = overdueDays({ planDate: '2026-10-20', status: 'pending' }, on('2026-10-26'));
    expect(a).toBe(b);
  });
});

describe('a plan nobody is waiting for', () => {
  it('is never late once it is done or cancelled', () => {
    for (const status of SETTLED_PLAN_STATUS) {
      expect(overdueDays({ planDate: '2026-01-01', status }, on('2026-10-26'))).toBe(0);
      expect(isPlanOverdue({ planDate: '2026-01-01', status }, on('2026-10-26'))).toBe(false);
    }
  });

  it('but a rescheduled or postponed one still is', () => {
    // "moved to some other day" with no new date is exactly the kind that goes quiet
    expect(isPlanOverdue({ planDate: '2026-10-01', status: 'rescheduled' }, on('2026-10-26'))).toBe(true);
    expect(isPlanOverdue({ planDate: '2026-10-01', status: 'postponed' }, on('2026-10-26'))).toBe(true);
  });

  it('and so is every state that means it has not happened yet', () => {
    for (const status of ['pending', 'waiting_confirmation', 'confirmed', 'on_route']) {
      expect(isPlanOverdue({ planDate: '2026-10-01', status }, on('2026-10-26'))).toBe(true);
    }
  });

  it('treats a missing status as still open', () => {
    expect(isPlanSettled(null)).toBe(false);
    expect(isPlanOverdue({ planDate: '2026-10-01' }, on('2026-10-26'))).toBe(true);
  });
});

describe('what the row says', () => {
  it('says nothing at all when the plan is not late', () => {
    expect(overdueLabel(0)).toBe('');
  });

  it('counts one day in the singular', () => {
    expect(overdueLabel(1)).toBe('1 day overdue');
    expect(overdueLabel(2)).toBe('2 days overdue');
  });
});
