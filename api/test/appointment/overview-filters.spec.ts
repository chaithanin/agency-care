import { readFileSync } from 'fs';
import { join } from 'path';
import { AppointmentController } from '../../src/appointment/appointment.controller';
import { appointmentCategory, planCategory, type ActivityCategory } from '../../src/appointment/activity-category';
import {
  OVERVIEW_STATUSES, appointmentStatusWhere, overdueBefore, overviewStatusOf, planIsOverdue,
} from '../../src/appointment/overview-filters';
import { bangkokToday } from '../../src/common/day-range';
import {
  OVERVIEW_STATUS_OPTIONS, type OverviewFilter, inOverviewFilter, isOverdue, overviewFilterLine,
} from '../../../web/src/utils/overviewBuckets';
import { evalWhere, selects } from './prisma-where-eval';

/**
 * The overview's Closer, Category and Status filters and its Overdue figure (owner, 2026-11-18).
 *
 * The invariant the drill-down was built on: a clicked figure lists EXACTLY as many rows as it
 * shows. Every new filter is applied by the server to every count and to the list, and the page
 * sorts the list with its own rule (utils/overviewBuckets.ts) - so the server's real `dashboard`
 * is run here on fixture rows, with its real `where`s evaluated against them (prisma-where-eval.ts,
 * SQL NULL logic included), for every combination of filters, and checked three ways:
 *   1. each figure == the rows the page's rule puts under it
 *   2. the rows == what the filters say should be there, worked out from the fixtures directly
 *   3. each filter really narrows (a control), so "equal" is never "all zero"
 */

type Row = Record<string, any>;

// Dates relative to the real Bangkok today, because the server takes "today" from the clock.
const TODAY = bangkokToday();
const day = (offset: number) => {
  const d = new Date(`${TODAY}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
const at = (offset: number) => new Date(`${day(offset)}T00:00:00.000Z`); // a @db.Date as Prisma returns it

const appt = (id: string, status: string, dayOffset: number, over: Row = {}) => ({
  id, apptNo: id, status, apptDate: at(dayOffset), deletedAt: null, startTime: at(dayOffset),
  apptType: 'showroom', meetingType: 'project_presentation', meetingMode: null, saleId: 'u-anna', closerId: null, ...over,
});
const plan = (id: string, status: string, dayOffset: number, over: Row = {}) => ({
  id, status, planDate: at(dayOffset), actionType: null, workflowTemplate: 'routine_visit', agency: null,
  employee: { id: `e-${id}`, name: 'x', userId: 'u-anna', user: { id: 'u-anna', name: 'Anna' } }, ...over,
});

const APPTS = [
  appt('a1', 'pending', -2),                                                         // overdue
  appt('a2', 'confirmed', -1, { closerId: 'u-carl' }),                               // overdue
  appt('a3', 'completed', -1),                                                       // closed: never overdue
  appt('a4', 'no_show', -1, { closerId: 'u-carl' }),                                 // closed
  appt('a5', 'cancelled', -1),                                                       // closed
  appt('a6', 'pending', 0, { saleId: 'u-ben' }),                                     // today: NOT overdue
  appt('a7', 'checked_in', -1, { meetingMode: 'marina_office', apptType: 'marina_office' }), // open, no figure - overdue
  appt('a8', 'waiting_confirmation', 1, { apptType: 'call' }),                       // future
  appt('a9', 'confirmed', 1, { meetingMode: 'online_meeting', apptType: 'online_meeting', closerId: 'u-carl', saleId: 'u-ben' }),
  appt('a10', 'pending', -1, { meetingType: 'training' }),                           // overdue, training
  appt('a11', 'pending', -1, { deletedAt: new Date() }),                             // deleted: nowhere
  appt('a12', 'pending', -9),                                                        // outside the range
];
const PLANS = [
  plan('p1', 'pending', -1),                                                         // overdue
  plan('p2', 'done', -1),                                                            // closed
  plan('p3', 'cancelled', -2),                                                       // closed
  plan('p4', 'confirmed', 0),                                                        // today: not overdue
  plan('p5', 'postponed', -2, { workflowTemplate: 'call_appointment' }),            // overdue, call/text
  plan('p6', 'on_route', 1, { workflowTemplate: null, actionType: 'Bring_Customer', employee: { id: 'e6', name: 'b', userId: 'u-ben', user: { id: 'u-ben', name: 'Ben' } } }),
  plan('p7', 'pending', -9),                                                         // outside the range
];
const FROM = day(-3);
const TO = day(2);
const inRange = (d: Date) => d.toISOString().slice(0, 10) >= FROM && d.toISOString().slice(0, 10) <= TO;

/** The server, on a database that answers its real `where`s against the fixtures. */
function server() {
  const wheres: { appt: Row[]; plan: Row[] } = { appt: [], plan: [] };
  const pick = (rows: Row[], where: Row) => rows.filter((r) => selects(r, where));
  const db = {
    appointment: {
      count: async ({ where }: { where: Row }) => { wheres.appt.push(where); return pick(APPTS, where).length; },
      findMany: async ({ where }: { where: Row }) => { wheres.appt.push(where); return pick(APPTS, where); },
    },
    visitPlan: {
      findMany: async ({ where }: { where: Row }) => { wheres.plan.push(where); return pick(PLANS, where); },
    },
  };
  return { ctl: new AppointmentController(db as never, {} as never, {} as never, {} as never, {} as never), wheres };
}

type Filters = { sellers?: string[]; closers?: string[]; cats?: ActivityCategory[]; status?: string };
const run = (f: Filters) =>
  server().ctl.dashboard(FROM, TO, f.sellers?.join(','), f.closers?.join(','), f.cats?.join(','), f.status) as Promise<Row>;

/** What the filters say should be listed - worked out from the fixtures, without the server. */
function expectedIds(f: Filters): string[] {
  const asItem = {
    appt: (a: Row) => ({ ...a, sourceType: 'appointment' }),
    plan: (p: Row) => ({ sourceType: 'site_visit', status: p.status, apptDate: p.planDate }),
  };
  const statusOk = (item: Row) => !f.status || inOverviewFilter(item, f.status as OverviewFilter, TODAY);
  const a = APPTS.filter((r) => !r.deletedAt && inRange(r.apptDate)
    && (!f.sellers?.length || f.sellers.includes(r.saleId))
    && (!f.closers?.length || f.closers.includes(r.closerId))
    && (!f.cats?.length || f.cats.includes(appointmentCategory(r)))
    && statusOk(asItem.appt(r)));
  const p = f.closers?.length ? [] : PLANS.filter((r) => inRange(r.planDate)
    && (!f.sellers?.length || f.sellers.includes(r.employee.userId))
    && (!f.cats?.length || f.cats.includes(planCategory(r)))
    && statusOk(asItem.plan(r)));
  return [...a, ...p].map((r) => r.id).sort();
}

const FIGURES: [OverviewFilter, string][] = [
  ['all', 'total'], ['confirmed', 'confirmed'], ['pending', 'pending'], ['completed', 'completed'],
  ['no_show', 'noShow'], ['cancelled', 'cancelled'], ['overdue', 'overdue'],
];

const COMBOS: Filters[] = [];
for (const status of [undefined, ...OVERVIEW_STATUSES]) {
  for (const cats of [undefined, ['agency_visit'], ['marina_office', 'call_text', 'training'], ['task']] as (ActivityCategory[] | undefined)[]) {
    for (const sellers of [undefined, ['u-anna']]) {
      for (const closers of [undefined, ['u-carl']]) COMBOS.push({ status, cats, sellers, closers });
    }
  }
}

describe('every figure lists exactly its count, under every combination of filters', () => {
  it(`${COMBOS.length} combinations: figure == its rows, and the rows == what the filters ask for`, async () => {
    for (const f of COMBOS) {
      const d = await run(f);
      const label = JSON.stringify(f);
      for (const [filter, field] of FIGURES) {
        const listed = d.todayItems.filter((i: Row) => inOverviewFilter(i, filter, d.today)).length;
        expect([label, filter, listed]).toEqual([label, filter, d[field]]);
      }
      expect([label, d.todayItems.map((i: Row) => i.id).sort()]).toEqual([label, expectedIds(f)]);
    }
  });

  it('control: unfiltered, the fixture exercises every figure, overdue included', async () => {
    const d = await run({});
    expect(FIGURES.map(([, field]) => d[field])).toEqual([
      // all  conf  pend  comp  no_show  canc  overdue
      16, 2, 7, 2, 1, 2, 6,
    ]);
    expect(d.today).toBe(TODAY);
  });

  it('control: each filter narrows - none of them is quietly ignored', async () => {
    const all = (await run({})).total;
    expect((await run({ status: 'overdue' })).total).toBe(6);
    expect((await run({ closers: ['u-carl'] })).todayItems.map((i: Row) => i.id).sort()).toEqual(['a2', 'a4', 'a9']);
    expect((await run({ cats: ['call_text'] })).todayItems.map((i: Row) => i.id).sort()).toEqual(['a8', 'p5']);
    expect((await run({ cats: ['task'] })).total).toBe(0); // a calendar-only category counts nothing - not everything
    for (const n of [6, 3, 2, 0]) expect(n).toBeLessThan(all);
  });
});

describe('OVERDUE', () => {
  const yesterday = day(-1);
  const item = (sourceType: string, status: string, apptDate: string) => ({ sourceType, status, apptDate: `${apptDate}T00:00:00.000Z` });

  it('an open item dated before today is overdue', () => {
    for (const s of ['pending', 'confirmed', 'waiting_confirmation', 'rescheduled', 'checked_in']) {
      expect(isOverdue(item('appointment', s, yesterday), TODAY)).toBe(true);
    }
    for (const s of ['pending', 'confirmed', 'postponed', 'on_route']) {
      expect(isOverdue(item('site_visit', s, yesterday), TODAY)).toBe(true);
      expect(planIsOverdue({ status: s, planDate: at(-1) }, TODAY)).toBe(true);
    }
  });

  it('control: the same item dated TODAY is not overdue - nor tomorrow', () => {
    expect(isOverdue(item('appointment', 'pending', TODAY), TODAY)).toBe(false);
    expect(isOverdue(item('appointment', 'pending', day(1)), TODAY)).toBe(false);
    expect(planIsOverdue({ status: 'pending', planDate: at(0) }, TODAY)).toBe(false);
  });

  it('a finished item is never overdue, however old', () => {
    for (const s of ['completed', 'cancelled', 'no_show']) expect(isOverdue(item('appointment', s, day(-30)), TODAY)).toBe(false);
    for (const s of ['done', 'cancelled']) {
      expect(isOverdue(item('site_visit', s, day(-30)), TODAY)).toBe(false);
      expect(planIsOverdue({ status: s, planDate: at(-30) }, TODAY)).toBe(false);
    }
  });

  it('the server\'s appointment `where` is the same rule as the page\'s, row by row', () => {
    const before = overdueBefore(TODAY);
    const where = appointmentStatusWhere('overdue', before)!;
    for (const s of ['pending', 'confirmed', 'checked_in', 'completed', 'cancelled', 'no_show', 'rescheduled']) {
      for (const off of [-30, -1, 0, 1]) {
        const row = appt('x', s, off);
        expect([s, off, evalWhere(row, where) === true]).toEqual([s, off, isOverdue({ ...row, sourceType: 'appointment' }, TODAY)]);
      }
    }
  });

  it('without a day to compare with, nothing is overdue (rather than everything)', () => {
    expect(isOverdue(item('appointment', 'pending', yesterday), '')).toBe(false);
    expect(inOverviewFilter(item('appointment', 'pending', yesterday), 'overdue')).toBe(false);
  });

  it('the line over the list names it', () => {
    expect(overviewFilterLine('overdue', 6, 16)).toBe('Showing 6 overdue of 16');
  });
});

describe('the filters reach every count', () => {
  it('closers: on all seven appointment counts and the list; no visit-plan query at all (a plan has no closer)', async () => {
    const { ctl, wheres } = server();
    await ctl.dashboard(FROM, TO, undefined, 'u-carl,u-dan');
    expect(wheres.appt).toHaveLength(8);
    for (const w of wheres.appt) expect(w.closerId).toEqual({ in: ['u-carl', 'u-dan'] });
    expect(wheres.plan).toHaveLength(0);
  });

  it('category and status: on all seven appointment counts, the list, and the visit-plan query', async () => {
    const { ctl, wheres } = server();
    await ctl.dashboard(FROM, TO, undefined, undefined, 'agency_visit,training', 'pending');
    expect(wheres.appt).toHaveLength(8);
    for (const w of wheres.appt) {
      expect(w.AND).toEqual(expect.arrayContaining([{ status: 'pending' }, expect.objectContaining({ OR: expect.any(Array) })]));
    }
    expect(wheres.plan).toHaveLength(1);
    expect(wheres.plan[0].AND).toHaveLength(2);
  });

  it('no filter adds nothing to any query - every existing caller is unchanged', async () => {
    const { ctl, wheres } = server();
    await ctl.dashboard(FROM, TO);
    // the six old counts and the list (index 6 is the Overdue count, whose own rule is its AND)
    const plain = [...wheres.appt.slice(0, 6), wheres.appt[7]];
    expect(plain).toHaveLength(7);
    for (const w of plain) for (const k of ['AND', 'closerId', 'saleId']) expect(Object.keys(w)).not.toContain(k);
    expect(wheres.appt[6].AND).toEqual([appointmentStatusWhere('overdue', overdueBefore(TODAY))]);
    expect(Object.keys(wheres.plan[0])).toEqual(['planDate']);
  });

  it('a status no visit plan is ever counted under (confirmed, no-show) skips the plans', async () => {
    for (const s of ['confirmed', 'no_show']) {
      const { ctl, wheres } = server();
      await ctl.dashboard(FROM, TO, undefined, undefined, undefined, s);
      expect([s, wheres.plan.length]).toEqual([s, 0]);
    }
  });

  it('status is cleaned: an unknown word is no filter, not an empty overview', async () => {
    expect(overviewStatusOf(' overdue ')).toBe('overdue');
    expect(overviewStatusOf('nonsense')).toBeNull();
    expect(overviewStatusOf(undefined)).toBeNull();
    expect((await run({ status: 'nonsense' })).total).toBe((await run({})).total);
  });

  it('the page offers the server\'s statuses, no more and no fewer', () => {
    expect(OVERVIEW_STATUS_OPTIONS.map((o) => o.key).sort()).toEqual([...OVERVIEW_STATUSES].sort());
  });
});

describe('the page', () => {
  const page = readFileSync(join(__dirname, '../../../web/src/pages/AppointmentPage.tsx'), 'utf8');

  it('sends closers, categories and status to the server, which counts with them', () => {
    expect(page).toContain("if (ovClosers.length) p.set('closerIds', ovClosers.join(','));");
    expect(page).toContain("if (ovCategories.length) p.set('categories', ovCategories.join(','));");
    expect(page).toContain("if (ovStatus) p.set('status', ovStatus);");
  });

  it('Overdue is a figure that filters the list like the others', () => {
    expect(page).toContain("{ label: 'Overdue',               value: dashboard.overdue ?? 0, color: '#B91C1C', filter: 'overdue' as const },");
  });

  it('the overview\'s Clear counts with countActive, so an empty list is not "set"', () => {
    expect(page).toContain('countActive(ovFrom, ovTo, ovSellers, ovClosers, ovCategories, ovStatus) > 0');
  });
});
