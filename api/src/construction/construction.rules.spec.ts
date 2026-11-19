import { canTransition, daysLate, displayStatus, nextDueDate } from './construction.rules';

// Wall-clock times in these cases are BANGKOK times (owner, 2026-11-19), and a due date is a
// @db.Date key (UTC midnight). Written explicitly so the answer does not depend on the clock of
// the machine running the tests - the old local-time strings passed here (Bangkok) and hid that
// the server (UTC) put the 17:00 deadline at midnight.
const at = (iso: string) => new Date(/Z$|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}+07:00`);
const key = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

/** QA — module 1 workflow. Overdue is computed; late submission is allowed. No DB. */
describe('construction rules — display status is derived, Overdue is computed', () => {
  const due = key('2026-09-16');
  it('before the due day it is Upcoming', () => {
    expect(displayStatus('pending', due, '17:00', at('2026-09-14T09:00:00'))).toBe('upcoming');
  });
  it('on the due day before the deadline it is Due', () => {
    expect(displayStatus('pending', due, '17:00', at('2026-09-16T10:00:00'))).toBe('due');
  });
  it('past the deadline while still pending it flips to Overdue on its own', () => {
    expect(displayStatus('pending', due, '17:00', at('2026-09-16T17:30:00'))).toBe('overdue');
    expect(displayStatus('pending', due, '17:00', at('2026-09-20T09:00:00'))).toBe('overdue');
  });
  it('once submitted it follows the review lifecycle, not the clock', () => {
    expect(displayStatus('submitted', due, '17:00', at('2026-09-30T00:00:00'))).toBe('submitted');
    expect(displayStatus('under_review', due, '17:00', at('2026-09-30T00:00:00'))).toBe('under_review');
    expect(displayStatus('approved', due, '17:00', at('2026-09-30T00:00:00'))).toBe('approved');
  });
});

describe('construction rules — late submission is allowed and measured', () => {
  const due = key('2026-09-16');
  it('on-time submission is 0 days late', () => {
    expect(daysLate(due, '17:00', at('2026-09-16T16:00:00'))).toBe(0);
  });
  it('after the deadline counts whole days late', () => {
    expect(daysLate(due, '17:00', at('2026-09-16T17:30:00'))).toBe(1);
    expect(daysLate(due, '17:00', at('2026-09-19T10:00:00'))).toBe(3);
  });
  it('not-yet-submitted is 0', () => {
    expect(daysLate(due, '17:00', null)).toBe(0);
  });
});

describe('construction rules — next round by frequency, not the 1st/16th', () => {
  it('weekly / semi-monthly / monthly step forward', () => {
    expect(nextDueDate(key('2026-09-16'), 'weekly').getUTCDate()).toBe(23);
    expect(nextDueDate(key('2026-09-16'), 'semi_monthly').getUTCDate()).toBe(1); // +15 -> Oct 1
    expect(nextDueDate(key('2026-09-16'), 'monthly').getUTCMonth()).toBe(9); // October
  });
});

describe('construction rules — legal transitions', () => {
  it('submit is allowed from pending (even overdue)', () => {
    expect(canTransition('pending', 'submitted').ok).toBe(true);
  });
  it('cannot jump pending -> approved', () => {
    expect(canTransition('pending', 'approved').ok).toBe(false);
  });
  it('reviewer can bounce back for changes', () => {
    expect(canTransition('under_review', 'pending').ok).toBe(true);
  });
  it('approved is terminal', () => {
    expect(canTransition('approved', 'pending').ok).toBe(false);
  });
});

describe('construction rules - the deadline is Bangkok time (owner, 2026-11-19)', () => {
  const due = key('2026-09-16');
  it('17:00 means 17:00 in Bangkok = 10:00 UTC, not 17:00 UTC (midnight Bangkok)', () => {
    // 10:30 UTC is 17:30 in Bangkok: past the deadline. The old local-clock rule on a UTC server
    // put the cut-off at 17:00 UTC and still called this Due.
    expect(displayStatus('pending', due, '17:00', new Date('2026-09-16T10:30:00Z'))).toBe('overdue');
    expect(displayStatus('pending', due, '17:00', new Date('2026-09-16T09:59:00Z'))).toBe('due');
  });
  it('the due day starts at Bangkok midnight: 06:00 on the 16th in Bangkok (23:00 UTC on the 15th) is Due', () => {
    expect(displayStatus('pending', due, '17:00', new Date('2026-09-15T23:00:00Z'))).toBe('due');
    expect(displayStatus('pending', due, '17:00', new Date('2026-09-15T16:59:00Z'))).toBe('upcoming');
  });
  it('days late are counted from the Bangkok cut-off', () => {
    expect(daysLate(due, '17:00', new Date('2026-09-16T10:00:00Z'))).toBe(0);
    expect(daysLate(due, '17:00', new Date('2026-09-16T10:01:00Z'))).toBe(1);
  });
});
