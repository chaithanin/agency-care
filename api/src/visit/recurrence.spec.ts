import { recurringDates, MAX_RECURRENCES } from './recurrence';

const iso = (d: Date[]) => d.map((x) => x.toISOString().slice(0, 10));

describe('recurringDates', () => {
  it('daily includes both ends', () => {
    expect(iso(recurringDates('2026-12-01', '2026-12-04', 'daily'))).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
  });
  it('weekly steps 7 days', () => {
    expect(iso(recurringDates('2026-12-01', '2026-12-20', 'weekly'))).toEqual(['2026-12-01', '2026-12-08', '2026-12-15']);
  });
  it('custom steps N days', () => {
    expect(iso(recurringDates('2026-12-01', '2026-12-10', 'custom', 3))).toEqual(['2026-12-01', '2026-12-04', '2026-12-07', '2026-12-10']);
  });
  it('monthly clamps the day-of-month instead of overflowing', () => {
    expect(iso(recurringDates('2027-01-31', '2027-04-30', 'monthly'))).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  });
  it('is capped', () => {
    expect(recurringDates('2026-01-01', '2099-01-01', 'daily')).toHaveLength(MAX_RECURRENCES);
  });
  it('returns just the first date when until is invalid', () => {
    expect(iso(recurringDates('2026-12-01', 'nope', 'daily'))).toEqual(['2026-12-01']);
  });
});
