import { BadRequestException } from '@nestjs/common';
import { DAY_PARTS, DAY_PEOPLE } from '../../src/intelligence/intelligence.contract';
import { dayActivityOf, holdPlacedOn } from '../../src/intelligence/intelligence.day-activity';
import type { Dataset } from '../../src/intelligence/intelligence.figures';
import { recordsOf } from '../../src/intelligence/intelligence.records';

/**
 * Sales activity day by day on the Management Dashboard's Visits tab (owner, 2026-12-26, a screenshot of
 * its "Day by day": "add sale. Holding. Bring customer. And show also whom assigned on this activities so
 * we can see clearly the amount figures and whom assigned in charge of this activities"). Five parts a
 * day from the dashboard's own records, the salespeople of each, and the same records a row per
 * salesperson; a day's holds open exactly the holds the day counted.
 */

const act = (id: string, type: 'visit' | 'visitedUs' | 'comm', date: string, people: string[], agencyId: string | null = 'a1') => ({
  id, type, date, people, agencyId, call: type === 'comm', text: false, reportState: 'written',
});
const hold = (id: string, side: 'holding' | 'reservation' | 'unsorted', holdingDate: string | null, reservationDate: string | null, people: string[]) => ({
  id, side, holdingDate, reservationDate, people, agencyId: 'a2', value: 3_000_000, units: 1, project: 'Rich Park', expiry: '2027-01-10',
  daysToExpiry: 15, expired: false, expiring: false, sellerName: 'ANNA', closerName: null, customerName: 'K. Somchai', agencyName: 'Agency Two',
});

function dataset(over: Partial<Record<keyof Dataset, unknown>> = {}): Dataset {
  return {
    range: { from: '2026-12-01', to: '2026-12-26', today: '2026-12-26' },
    sees: 'company',
    notes: [],
    people: [
      { id: 'anna', name: 'ANNA', team: 'Team A', teamId: 't1', sells: true },
      { id: 'taisa', name: 'Taisa', team: 'Team A', teamId: 't1', sells: true },
      { id: 'harry', name: 'Harry', team: 'Team B', teamId: 't2', sells: true },
    ],
    agencies: [{ id: 'a1', name: 'Agency One', code: null }, { id: 'a2', name: 'Agency Two', code: null }],
    activities: [
      act('v1', 'visit', '2026-12-05', ['anna']),
      act('v2', 'visit', '2026-12-05', ['anna', 'taisa']),
      act('u1', 'visitedUs', '2026-12-05', ['taisa'], 'a2'),
      // a call is not part of this chart
      act('c1', 'comm', '2026-12-05', ['anna']),
      act('v3', 'visit', '2026-12-20', []),
    ],
    customers: [
      { id: 'cu1', introduced: true, registered: '2026-12-05', agencyId: 'a1', people: ['harry'] },
      // a walk-in brought by no agency is not "brought"
      { id: 'cu2', introduced: false, registered: '2026-12-05', agencyId: null, people: ['harry'] },
    ],
    holds: [
      hold('h1', 'holding', '2026-12-20', null, ['taisa']),
      hold('h2', 'reservation', '2026-11-28', '2026-12-20', ['taisa']),
      // placed before the dates: on the board now, but not a hold of these days
      hold('h3', 'holding', '2026-11-15', null, ['taisa']),
    ],
    sales: [
      { id: 's1', date: '2026-12-20', units: 2, value: 6_000_000, people: ['anna', 'harry'], agencyId: 'a1' },
    ],
    inSight: null,
    ...over,
  } as unknown as Dataset;
}

describe('the day a hold was placed', () => {
  it('a reservation on its reservation day, a hold on the day it was held', () => {
    expect(holdPlacedOn({ side: 'reservation', holdingDate: '2026-11-28', reservationDate: '2026-12-20' })).toBe('2026-12-20');
    expect(holdPlacedOn({ side: 'holding', holdingDate: '2026-12-20', reservationDate: '2026-12-22' })).toBe('2026-12-20');
    // the other date when its own is missing; nothing when both are
    expect(holdPlacedOn({ side: 'holding', holdingDate: null, reservationDate: '2026-12-22' })).toBe('2026-12-22');
    expect(holdPlacedOn({ side: 'unsorted', holdingDate: null, reservationDate: null })).toBeNull();
  });
});

describe('sales activity day by day', () => {
  const a = dayActivityOf(dataset());
  const day = (d: string) => a.days.find((x) => x.day === d)!;

  it('each part on its own day, oldest first, the days with something only', () => {
    expect(a.days.map((d) => d.day)).toEqual(['2026-12-05', '2026-12-20']);
    expect(day('2026-12-05').counts).toEqual({ visits: 2, visitedUs: 1, customers: 1, holds: 0, sales: 0 });
    expect(day('2026-12-20').counts).toEqual({ visits: 1, visitedUs: 0, customers: 0, holds: 2, sales: 2 });
    expect(day('2026-12-20').salesValue).toBe(6_000_000);
  });

  it('the totals count each record once; a hold placed before the dates is not one of them', () => {
    expect(a.total).toEqual({ visits: 3, visitedUs: 1, customers: 1, holds: 2, sales: 2 });
    expect(a.salesValue).toBe(6_000_000);
  });

  it('a day names who was in charge of each part, the most first', () => {
    expect(day('2026-12-05').who.visits.parts.map((p) => [p.label, p.value])).toEqual([['ANNA', 2], ['Taisa', 1]]);
    expect(day('2026-12-05').who.customers.parts.map((p) => p.label)).toEqual(['Harry']);
    // a sale counts its units for each salesperson on it, with its value
    expect(day('2026-12-20').who.sales.parts).toEqual([
      { id: 'anna', label: 'ANNA', value: 2, amount: 6_000_000 },
      { id: 'harry', label: 'Harry', value: 2, amount: 6_000_000 },
    ]);
    // a record that names nobody is said to, not dropped
    expect(day('2026-12-20').who.visits.parts).toEqual([{ id: '', label: 'No salesperson recorded', value: 1, amount: null }]);
    expect(day('2026-12-20').who.customers).toEqual({ parts: [], more: null });
  });

  it('the salesperson rows: every record is each salesperson\'s on it, the most sold first, nobody last', () => {
    expect(a.sellers.map((r) => r.sellerId)).toEqual(['anna', 'harry', 'taisa', '']);
    const anna = a.sellers[0];
    expect(anna).toMatchObject({ name: 'ANNA', team: 'Team A', counts: { visits: 2, visitedUs: 0, customers: 0, holds: 0, sales: 2 }, salesValue: 6_000_000, agencies: 1 });
    expect(a.sellers.find((r) => r.sellerId === 'taisa')).toMatchObject({ counts: { visits: 1, visitedUs: 1, holds: 2 }, agencies: 2 });
    expect(a.sellers[3]).toMatchObject({ name: 'No salesperson recorded', team: null, counts: { visits: 1 } });
    // shared records make the rows add up to more than the totals - the page says so
    const visitsInRows = a.sellers.reduce((n, r) => n + r.counts.visits, 0);
    expect(visitsInRows).toBe(4);
    expect(visitsInRows).toBeGreaterThan(a.total.visits);
  });

  it('the records that name nobody stay at the bottom, however many they are', () => {
    const lots = dayActivityOf(dataset({ activities: Array.from({ length: 9 }, (_, i) => act(`n${i}`, 'visit', '2026-12-10', [])) }));
    expect(lots.sellers.map((r) => r.sellerId)).toEqual(['harry', 'anna', 'taisa', '']);
    expect(lots.sellers[3].counts.visits).toBe(9);
  });

  it('a salesperson the reader may not see is not named; the record still counts, and is never "nobody recorded"', () => {
    const own = dayActivityOf(dataset({ inSight: ['anna'] }));
    expect(own.total).toEqual({ visits: 3, visitedUs: 1, customers: 1, holds: 2, sales: 2 });
    const d5 = own.days.find((d) => d.day === '2026-12-05')!;
    expect(d5.who.visits.parts.map((p) => p.id)).toEqual(['anna']);
    // Taisa's visit to us and Harry's customer count on the day, under no name
    expect(d5.counts.visitedUs).toBe(1);
    expect(d5.who.visitedUs).toEqual({ parts: [], more: null });
    expect(d5.who.customers).toEqual({ parts: [], more: null });
    // only the visit that names no one at all is "nobody recorded"
    expect(own.sellers.map((r) => r.sellerId)).toEqual(['anna', '']);
    expect(own.sellers[1].counts).toEqual({ visits: 1, visitedUs: 0, customers: 0, holds: 0, sales: 0 });
  });

  it('a busy day names the first few and counts the rest', () => {
    const many = Array.from({ length: DAY_PEOPLE + 3 }, (_, i) => `p${i}`);
    const a2 = dayActivityOf(dataset({
      people: many.map((id) => ({ id, name: id.toUpperCase(), team: null, teamId: null, sells: true })),
      activities: many.map((id, i) => act(`x${i}`, 'visit', '2026-12-10', [id])),
      customers: [], holds: [], sales: [],
    }));
    const who = a2.days[0].who.visits;
    expect(who.parts).toHaveLength(DAY_PEOPLE);
    expect(who.more).toEqual({ count: 3, value: 3 });
  });

  it('nothing on these dates is no days and zero totals', () => {
    const none = dayActivityOf(dataset({ activities: [], customers: [], holds: [], sales: [] }));
    expect(none.days).toEqual([]);
    expect(none.sellers).toEqual([]);
    expect(none.total).toEqual(Object.fromEntries(DAY_PARTS.map((p) => [p, 0])));
  });
});

describe('a day\'s holds open exactly the holds it counted', () => {
  it('the key placed lists both sides placed on these dates, and no other', () => {
    const ds = dataset();
    const list = recordsOf(ds, 'holdings', 'placed');
    expect(list.rows.map((r) => r.id).sort()).toEqual(['h1', 'h2']);
    expect(list.title).toContain('Placed on these dates');
    expect(list.counts).toMatch(/placed on these dates/);
    // one day, as a part of a bar narrows it
    const oneDay = recordsOf({ ...ds, range: { ...ds.range, from: '2026-12-20', to: '2026-12-20' } } as Dataset, 'holdings', 'placed');
    expect(oneDay.rows.map((r) => r.id).sort()).toEqual(['h1', 'h2']);
    const before = recordsOf({ ...ds, range: { ...ds.range, from: '2026-12-01', to: '2026-12-19' } } as Dataset, 'holdings', 'placed');
    expect(before.rows).toEqual([]);
    // the board as it stands is still every hold
    expect(recordsOf(ds, 'holdings', 'all').rows).toHaveLength(3);
  });

  it('NEGATIVE - placed belongs to holdings only', () => {
    expect(() => recordsOf(dataset(), 'reservations', 'placed')).toThrow(BadRequestException);
    expect(() => recordsOf(dataset(), 'sales', 'placed')).toThrow(BadRequestException);
  });
});
