import 'reflect-metadata';
import { COMMISSION_DUE_DAYS, commissionDue, dueDateFrom } from '../../src/commission/commission-due';

/**
 * When the agency's commission falls due (owner's rule, 2026-10-05).
 *
 * "When we add a booking sold unit we will mark the contract date. One week after the contract date
 * is the commission payment we need to pay the agency."
 *
 * Three things are worth holding down. The date is DERIVED, so a corrected contract date corrects
 * the due date rather than leaving a stale one behind. A deal with no contract date says so instead
 * of falling back to the booking date, which is a different day and would quietly make things look
 * due when they are not. And an entry that is paid, cancelled or rejected is not waiting on anybody.
 */
const agencyEntry = (over: Record<string, unknown> = {}) =>
  ({ recipientType: 'agency', status: 'approved', paidAt: null, ...over }) as never;

describe('the rule itself', () => {
  it('is one week, counted from the contract date', () => {
    expect(COMMISSION_DUE_DAYS).toBe(7);
    expect(dueDateFrom('2026-10-01')).toBe('2026-10-08');
  });

  it('counts across a month and a year end without drifting', () => {
    expect(dueDateFrom('2026-10-28')).toBe('2026-11-04');
    expect(dueDateFrom('2026-12-29')).toBe('2027-01-05');
    // A leap year: 2028-02-25 + 7 lands on the 3rd, because February has 29 days that year.
    expect(dueDateFrom('2028-02-25')).toBe('2028-03-03');
  });

  it('gives nothing back for a missing or unreadable date rather than inventing one', () => {
    expect(dueDateFrom(null)).toBeNull();
    expect(dueDateFrom(undefined)).toBeNull();
    expect(dueDateFrom('not a date')).toBeNull();
  });
});

describe('what an entry is waiting on', () => {
  it('is not due before the date, due on it, and overdue after', () => {
    expect(commissionDue(agencyEntry(), '2026-10-01', '2026-10-07')).toMatchObject({ dueDate: '2026-10-08', state: 'not_due' });
    expect(commissionDue(agencyEntry(), '2026-10-01', '2026-10-08')).toMatchObject({ state: 'due', daysOverdue: 0 });
    expect(commissionDue(agencyEntry(), '2026-10-01', '2026-10-11')).toMatchObject({ state: 'overdue', daysOverdue: 3 });
  });

  it('says so plainly when the deal has no contract date', () => {
    // The trap avoided here: falling back to the booking date, which is a different day, would make
    // entries look overdue that nobody has agreed a date for.
    expect(commissionDue(agencyEntry(), null, '2026-10-11'))
      .toEqual({ dueDate: null, state: 'no_contract_date', daysOverdue: null });
  });

  it('a paid entry keeps the date it was due by, so a late payment still reads as late', () => {
    const out = commissionDue(agencyEntry({ status: 'paid' }), '2026-10-01', '2026-10-20');
    expect(out).toMatchObject({ dueDate: '2026-10-08', state: 'paid', daysOverdue: null });
  });

  it('treats a paidAt as paid even if the status has not caught up', () => {
    expect(commissionDue(agencyEntry({ paidAt: new Date('2026-10-09') }), '2026-10-01', '2026-10-20').state).toBe('paid');
  });

  it('a cancelled, rejected or reversed entry is never overdue', () => {
    for (const status of ['cancelled', 'rejected', 'reversed']) {
      expect(commissionDue(agencyEntry({ status }), '2026-10-01', '2026-12-01').state).toBe('not_applicable');
    }
  });

  it('only applies to what is owed to the agency side', () => {
    // A seller's or closer's commission goes through payroll on its own cycle; this rule is not
    // about them, and marking them overdue would be a figure nobody should act on.
    for (const recipientType of ['seller', 'closer']) {
      expect(commissionDue(agencyEntry({ recipientType }), '2026-10-01', '2026-12-01'))
        .toEqual({ dueDate: null, state: 'not_applicable', daysOverdue: null });
    }
    for (const recipientType of ['agency', 'agent', 'referral']) {
      expect(commissionDue(agencyEntry({ recipientType }), '2026-10-01', '2026-12-01').state).toBe('overdue');
    }
  });

  it('does not shift by a day because of where the server runs', () => {
    // A contract date arriving as a full timestamp late in the day must still give the same answer.
    expect(dueDateFrom(new Date('2026-10-01T23:30:00.000Z'))).toBe('2026-10-08');
    expect(dueDateFrom(new Date('2026-10-01T00:30:00.000Z'))).toBe('2026-10-08');
  });
});
