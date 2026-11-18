import { readFileSync } from 'fs';
import { join } from 'path';
import { AppointmentController } from '../../src/appointment/appointment.controller';
import { inOverviewFilter, overviewBucketOf, overviewFilterLine } from '../../../web/src/utils/overviewBuckets';

/**
 * The Activity Calendar overview figures open the data behind them (asked 2026-11-18).
 *
 * A click filters the list already on the page, which came in the same response as the figures.
 * The one thing that can go wrong is the sorting rule: if the page sorts an item into a different
 * figure than the server counted it under, the list shows a number that is not the figure - worse
 * than a figure that does not open at all. So the server's own `dashboard` is run on sample data
 * and the page's rule is checked against every figure it returns.
 */

type Row = Record<string, any>;

function serverWith(appointments: Row[], plans: Row[]) {
  const pick = (where: Row) => appointments.filter((a) => !a.deletedAt && (!where.status || a.status === where.status));
  const db = {
    appointment: {
      count: async ({ where }: { where: Row }) => pick(where).length,
      findMany: async ({ where }: { where: Row }) => pick(where),
    },
    visitPlan: { findMany: async () => plans },
  };
  return new AppointmentController(db as never, {} as never, {} as never, {} as never, {} as never);
}

const appt = (id: string, status: string, over: Row = {}) => ({ id, status, apptNo: id, apptType: 'gallery', meetingType: 'x', apptDate: '2026-11-18', deletedAt: null, ...over });
const plan = (id: string, status: string) => ({ id, status, planDate: '2026-11-18', actionType: 'visit', agency: null, employee: null });

// Every status the system has, appointments and plans, including the ones counted under no figure.
const APPOINTMENTS = [
  appt('a1', 'confirmed'), appt('a2', 'pending'), appt('a3', 'pending'), appt('a4', 'completed'),
  appt('a5', 'no_show'), appt('a6', 'cancelled'), appt('a7', 'waiting_confirmation'), appt('a8', 'rescheduled'),
  appt('a9', 'checked_in'), appt('a10', 'completed', { deletedAt: new Date() }),
];
const PLANS = [plan('p1', 'done'), plan('p2', 'cancelled'), plan('p3', 'planned'), plan('p4', 'in_progress'), plan('p5', 'done')];

describe('a clicked figure lists exactly as many as it shows', () => {
  it('for every figure the server returns', async () => {
    const d = await serverWith(APPOINTMENTS, PLANS).dashboard('2026-11-18', '2026-11-18') as Row;
    const count = (f: Parameters<typeof inOverviewFilter>[1]) => d.todayItems.filter((i: Row) => inOverviewFilter(i, f)).length;
    expect(count('all')).toBe(d.total);
    expect(count('confirmed')).toBe(d.confirmed);
    expect(count('pending')).toBe(d.pending);
    expect(count('completed')).toBe(d.completed);
    expect(count('no_show')).toBe(d.noShow);
    expect(count('cancelled')).toBe(d.cancelled);
    // control: the sample really exercises every figure, so equal is not "all zero"
    expect([d.total, d.confirmed, d.pending, d.completed, d.noShow, d.cancelled]).toEqual([14, 1, 4, 3, 1, 2]);
  });

  it('a figure of zero lists nothing', async () => {
    const d = await serverWith([appt('a1', 'pending')], []).dashboard('2026-11-18', '2026-11-18') as Row;
    expect(d.confirmed).toBe(0);
    expect(d.todayItems.filter((i: Row) => inOverviewFilter(i, 'confirmed'))).toEqual([]);
  });
});

describe('the sorting rule', () => {
  it('an appointment goes under its own status', () => {
    for (const s of ['confirmed', 'pending', 'completed', 'no_show', 'cancelled']) {
      expect(overviewBucketOf({ sourceType: 'appointment', status: s })).toBe(s);
    }
  });

  it('a status no figure counts belongs to the total only', () => {
    for (const s of ['waiting_confirmation', 'rescheduled', 'checked_in', '', null]) {
      expect(overviewBucketOf({ sourceType: 'appointment', status: s })).toBeNull();
      expect(inOverviewFilter({ sourceType: 'appointment', status: s }, 'all')).toBe(true);
    }
  });

  it('a visit plan: done is completed, cancelled is cancelled, anything else is pending', () => {
    expect(overviewBucketOf({ sourceType: 'site_visit', status: 'done' })).toBe('completed');
    expect(overviewBucketOf({ sourceType: 'site_visit', status: 'cancelled' })).toBe('cancelled');
    expect(overviewBucketOf({ sourceType: 'site_visit', status: 'planned' })).toBe('pending');
    expect(overviewBucketOf({ sourceType: 'site_visit', status: 'confirmed' })).toBe('pending');
  });

  it('the line over the list says how many of what', () => {
    expect(overviewFilterLine('all', 472, 472)).toBe('');
    expect(overviewFilterLine('cancelled', 25, 472)).toBe('Showing 25 cancelled of 472');
    expect(overviewFilterLine('no_show', 0, 472)).toBe('Showing 0 no-show of 472');
  });
});

describe('the page', () => {
  const page = readFileSync(join(__dirname, '../../../web/src/pages/AppointmentPage.tsx'), 'utf8');

  it('every figure is a drill-down that filters this page', () => {
    // 2026-11-18: + Overdue, the seventh figure (was 6 with the regex not naming overdue)
    expect(page.match(/filter: '(all|confirmed|pending|completed|no_show|cancelled|overdue)' as const/g)).toHaveLength(7);
    expect(page).toContain("onClick={() => setOverviewFilter(overviewFilter === k.filter ? 'all' : k.filter)}");
  });

  it('the list under the figures is the filtered one, with a way back', () => {
    expect(page).toContain('{overviewItems.map(a => (');
    // 2026-11-18: the rule takes the server's Bangkok day, for the Overdue figure
    expect(page).toContain('dashboard.todayItems.filter((a) => inOverviewFilter(a, overviewFilter, dashboard.today))');
    expect(page).toContain(`onClick={() => setOverviewFilter('all')}>Show all</Button>`);
  });
});

// ─── searching the overview by day and by seller (2026-11-18) ─────────────────

import { overviewSellerIds } from '../../src/appointment/appointment.controller';
import { overviewRange } from '../../../web/src/utils/overviewBuckets';

describe('the overview for chosen sellers', () => {
  // The server is asked with a seller list; every count and the list carry the same filter.
  function serverRecording(appointments: Row[], plans: Row[]) {
    const wheres: Row[] = [];
    const matches = (a: Row, where: Row) => !a.deletedAt && (!where.status || a.status === where.status)
      && (!where.saleId?.in || where.saleId.in.includes(a.saleId));
    const db = {
      appointment: {
        count: async ({ where }: { where: Row }) => { wheres.push(where); return appointments.filter((a) => matches(a, where)).length; },
        findMany: async ({ where }: { where: Row }) => { wheres.push(where); return appointments.filter((a) => matches(a, where)); },
      },
      visitPlan: {
        findMany: async ({ where }: { where: Row }) => { wheres.push({ plan: where }); return plans.filter((p) => !where.employee || where.employee.userId.in.includes(p.employee?.userId)); },
      },
    };
    return { ctl: new AppointmentController(db as never, {} as never, {} as never, {} as never, {} as never), wheres };
  }
  const A = [appt('a1', 'pending', { saleId: 'u-osman' }), appt('a2', 'cancelled', { saleId: 'u-osman' }), appt('a3', 'pending', { saleId: 'u-anna' })];
  const P = [{ ...plan('p1', 'done'), employee: { userId: 'u-osman' } }, { ...plan('p2', 'planned'), employee: { userId: 'u-anna' } }];

  it('counts and lists only their appointments and visit plans', async () => {
    const { ctl } = serverRecording(A, P);
    const d = await ctl.dashboard('2026-11-18', '2026-11-18', 'u-osman') as Row;
    expect([d.total, d.pending, d.cancelled, d.completed]).toEqual([3, 1, 1, 1]);
    expect(d.todayItems.map((i: Row) => i.id).sort()).toEqual(['a1', 'a2', 'p1']);
    expect(d.saleIds).toEqual(['u-osman']);
  });

  it('every one of the seven counts and the list carries the filter - none is left counting everybody', async () => {
    const { ctl, wheres } = serverRecording(A, P);
    await ctl.dashboard('2026-11-18', '2026-11-18', 'u-osman,u-anna');
    const apptWheres = wheres.filter((w) => !w.plan);
    expect(apptWheres).toHaveLength(8); // 2026-11-18: + the Overdue count (was 7)
    for (const w of apptWheres) expect(w.saleId).toEqual({ in: ['u-osman', 'u-anna'] });
    expect(wheres.find((w) => w.plan)!.plan.employee).toEqual({ userId: { in: ['u-osman', 'u-anna'] } });
  });

  it('a clicked figure still lists exactly its count with sellers chosen', async () => {
    const { ctl } = serverRecording(A, P);
    const d = await ctl.dashboard('2026-11-18', '2026-11-18', 'u-osman') as Row;
    for (const [f, n] of [['pending', d.pending], ['cancelled', d.cancelled], ['completed', d.completed], ['all', d.total]] as const) {
      expect(d.todayItems.filter((i: Row) => inOverviewFilter(i, f)).length).toBe(n);
    }
  });

  it('no sellers chosen is everybody, as before', async () => {
    const { ctl, wheres } = serverRecording(A, P);
    const d = await ctl.dashboard('2026-11-18', '2026-11-18') as Row;
    expect(d.total).toBe(5);
    expect(wheres.every((w) => !('saleId' in w) && !(w.plan && 'employee' in w.plan))).toBe(true);
  });

  it('the seller list is cleaned: blanks dropped, repeats once, at most 20', () => {
    expect(overviewSellerIds(' u1, ,u2,u1 ')).toEqual(['u1', 'u2']);
    expect(overviewSellerIds(undefined)).toEqual([]);
    expect(overviewSellerIds(Array.from({ length: 30 }, (_, i) => `u${i}`).join(','))).toHaveLength(20);
  });
});

describe('the overview dates', () => {
  const cal = { from: '2026-11-01', to: '2026-11-30' };

  it('blank is the Calendar tab\'s period, as before', () => {
    expect(overviewRange('', '', cal)).toEqual({ from: '2026-11-01', to: '2026-11-30', error: null });
  });

  it('one date is that day', () => {
    expect(overviewRange('2026-11-18', '', cal)).toEqual({ from: '2026-11-18', to: '2026-11-18', error: null });
    expect(overviewRange('', '2026-11-18', cal)).toEqual({ from: '2026-11-18', to: '2026-11-18', error: null });
  });

  it('a range is the range; backwards is said, not sent', () => {
    expect(overviewRange('2026-11-10', '2026-11-18', cal).error).toBeNull();
    expect(overviewRange('2026-11-18', '2026-11-10', cal).error).toBe('The "To" date is before the "From" date.');
  });

  it('the page sends the dates and sellers, and keeps the other date as shown when one is edited', () => {
    const page = readFileSync(join(__dirname, '../../../web/src/pages/AppointmentPage.tsx'), 'utf8');
    expect(page).toContain("if (ovSellers.length) p.set('saleIds', ovSellers.join(','));");
    expect(page).toContain('const p = new URLSearchParams({ from: ovRange.from, to: ovRange.to });');
    expect(page).toContain('onChange={(e) => { setOvFrom(e.target.value); if (!ovTo) setOvTo(calRange.to); }}');
    expect(page).toContain('{ovRange.error && <Alert severity="warning"');
  });
});
