/**
 * Sales activity day by day, on the Management Dashboard's Visits tab (owner, 2026-12-26, a screenshot of
 * its "Day by day" chart: "Please fix this report to add sale. Holding. Bring customer. And show also whom
 * assigned on this activities so we can see clearly the amount figures and whom assigned in charge of this
 * activities. Report need to be improved as professionally so we can understand the performance of sales
 * team and their agency and sales activities").
 *
 * Each day: the visits we made to agencies, the agencies' visits to us, the customers agencies brought, the
 * holds placed and the units sold - with the salespeople in charge of each - and the same records a row per
 * salesperson. Counted from the very facts the rest of the dashboard counts and lists (intelligence.figures.ts
 * Dataset), so a part of a day opens the records it counted:
 *   - visits, visitedUs: the activities of those types, on their day;
 *   - customers: the customers an agency introduced, on the day they registered (each once);
 *   - holds: the holds and reservations on the deal board now, on the day they were placed (a hold
 *     released since is no longer on the board, so it is not here);
 *   - sales: the units sold on the deal board (won deals), on their sale day, with their value.
 * Pure.
 */
import { round2 } from '../common/money';
import {
  DAY_PARTS, DAY_PEOPLE,
  type ChartParts, type DayActivity, type DayActivityAnswer, type DayPart, type SellerActivityRow,
} from './intelligence.contract';
// types only: intelligence.figures.ts calls this module, so it is not imported from at run time
import type { Dataset } from './intelligence.figures';
import type { HoldFact } from './intelligence.rows';

/** The day a hold was placed: a reservation on its reservation day, a hold on the day it was held. */
export const holdPlacedOn = (h: Pick<HoldFact, 'side' | 'holdingDate' | 'reservationDate'>): string | null =>
  (h.side === 'reservation' ? h.reservationDate ?? h.holdingDate : h.holdingDate ?? h.reservationDate) ?? null;

/** The people a record is credited to, the ones the reader may see - intelligence.figures.ts creditedTo. */
const creditedTo = (ds: Pick<Dataset, 'inSight'>, f: { people: readonly string[] }) => f.people.filter((id) => !ds.inSight || ds.inSight.includes(id));

/**
 * One record of a part: its day, the people in charge, its agency, and what it adds. `names` is who it is
 * put under: its people the reader may see; '' (nobody recorded) only when it names no one at all. A record
 * of only colleagues out of the reader's sight still counts, under no name - as the dashboard's salesperson
 * table leaves them out - and is never called "nobody recorded".
 */
interface Item { part: DayPart; day: string; names: string[]; agencyId: string | null; value: number; amount: number }

const zero = (): Record<DayPart, number> => Object.fromEntries(DAY_PARTS.map((p) => [p, 0])) as Record<DayPart, number>;

function partsOf(counts: Map<string, { value: number; amount: number }>, nameOf: (id: string) => string, money: boolean): ChartParts {
  const all = [...counts.entries()]
    .map(([id, t]) => ({ id, label: nameOf(id), value: t.value, amount: money ? round2(t.amount) : null }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  const rest = all.slice(DAY_PEOPLE);
  return {
    parts: all.slice(0, DAY_PEOPLE),
    more: rest.length ? { count: rest.length, value: rest.reduce((n, p) => n + p.value, 0) } : null,
  };
}

export function dayActivityOf(ds: Dataset): DayActivityAnswer {
  const { from, to } = ds.range;
  const inDates = (d: string | null | undefined): d is string => !!d && d.slice(0, 10) >= from && d.slice(0, 10) <= to;
  const people = new Map(ds.people.map((p) => [p.id, p]));
  const nameOf = (id: string) => (id ? people.get(id)?.name ?? 'Unknown' : 'No salesperson recorded');

  const items: Item[] = [];
  const add = (part: DayPart, day: string | null | undefined, f: { people: readonly string[]; agencyId: string | null }, value = 1, amount = 0) => {
    if (!inDates(day)) return;
    const seen = creditedTo(ds, f);
    items.push({ part, day: day.slice(0, 10), names: seen.length ? seen : f.people.length ? [] : [''], agencyId: f.agencyId, value, amount });
  };
  for (const f of ds.activities) {
    if (f.type === 'visit') add('visits', f.date, f);
    else if (f.type === 'visitedUs') add('visitedUs', f.date, f);
  }
  for (const c of ds.customers) if (c.introduced) add('customers', c.registered, c);
  for (const h of ds.holds) add('holds', holdPlacedOn(h), h);
  for (const s of ds.sales) add('sales', s.date, s, s.units, s.value);

  // day by day
  const days = new Map<string, { counts: Record<DayPart, number>; value: number; who: Map<DayPart, Map<string, { value: number; amount: number }>> }>();
  const total = zero();
  let salesValue = 0;
  for (const it of items) {
    let d = days.get(it.day);
    if (!d) { d = { counts: zero(), value: 0, who: new Map() }; days.set(it.day, d); }
    d.counts[it.part] += it.value;
    total[it.part] += it.value;
    if (it.part === 'sales') { d.value += it.amount; salesValue += it.amount; }
    let w = d.who.get(it.part);
    if (!w) { w = new Map(); d.who.set(it.part, w); }
    for (const id of it.names) {
      const t = w.get(id) ?? { value: 0, amount: 0 };
      t.value += it.value; t.amount += it.amount;
      w.set(id, t);
    }
  }
  const dayList: DayActivity[] = [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, d]) => ({
    day,
    counts: d.counts,
    salesValue: round2(d.value),
    who: Object.fromEntries(DAY_PARTS.map((p) => [p, partsOf(d.who.get(p) ?? new Map(), nameOf, p === 'sales')])) as Record<DayPart, ChartParts>,
  }));

  // a row per salesperson: a record is every salesperson's on it
  const sellers = new Map<string, { counts: Record<DayPart, number>; value: number; agencies: Set<string> }>();
  for (const it of items) {
    for (const id of it.names) {
      let r = sellers.get(id);
      if (!r) { r = { counts: zero(), value: 0, agencies: new Set() }; sellers.set(id, r); }
      r.counts[it.part] += it.value;
      if (it.part === 'sales') r.value += it.amount;
      if (it.agencyId) r.agencies.add(it.agencyId);
    }
  }
  const weight = (c: Record<DayPart, number>) => DAY_PARTS.reduce((n, p) => n + c[p], 0);
  const sellerList: SellerActivityRow[] = [...sellers.entries()]
    .map(([id, r]) => ({
      sellerId: id, name: nameOf(id), team: id ? people.get(id)?.team ?? null : null,
      counts: r.counts, salesValue: round2(r.value), agencies: r.agencies.size,
    }))
    // the most sold first, then the most activity; the records that name nobody always at the bottom
    .sort((a, b) => Number(!a.sellerId) - Number(!b.sellerId) || b.counts.sales - a.counts.sales || weight(b.counts) - weight(a.counts) || a.name.localeCompare(b.name));

  return { days: dayList, sellers: sellerList, total, salesValue: round2(salesValue) };
}
