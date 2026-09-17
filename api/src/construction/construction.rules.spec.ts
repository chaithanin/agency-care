import { canTransition, daysLate, displayStatus, nextDueDate } from './construction.rules';

const at = (iso: string) => new Date(iso);

/** QA — module 1 workflow. Overdue is computed; late submission is allowed. No DB. */
describe('construction rules — display status is derived, Overdue is computed', () => {
  const due = at('2026-09-16T00:00:00');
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
  const due = at('2026-09-16T00:00:00');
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
    expect(nextDueDate(at('2026-09-16T00:00:00'), 'weekly').getDate()).toBe(23);
    expect(nextDueDate(at('2026-09-16T00:00:00'), 'semi_monthly').getDate()).toBe(1); // +15 -> Oct 1
    expect(nextDueDate(at('2026-09-16T00:00:00'), 'monthly').getMonth()).toBe(9); // October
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
