import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { DashboardService } from '../../src/dashboard/dashboard.service';
import { SELLER_ACTIVITY_BUCKETS } from '../../src/dashboard/seller-activity-split';

/**
 * Dashboard -> Seller Performance: every figure opens what it counts.
 *
 * Requested 2026-12-03 (screenshot of the table): "fix this dashboard to be integrated, when we
 * click the number it should be open and show the data". The table showed AGENCY and five
 * "done / planned" columns per salesperson, and none of them opened anything.
 *
 * Now a "done / planned" cell opens the planned plans behind it (GET /dashboard/seller-plans), each
 * marked done or not, and the AGENCY figure opens the agencies assigned (GET
 * /dashboard/seller-agencies). The two "no column" extras open the same way.
 *
 * What these tests prove:
 *  - for EVERY bucket, the list has exactly as many rows as the table's "planned" figure, and as
 *    many done rows as its "done" figure - driven through `overview` and `sellerPlans` on one
 *    fixture, so the two cannot drift apart;
 *  - both read the same planDate bounds;
 *  - the negative cases: cancelled / rescheduled / postponed are not listed; a missing or unknown
 *    salesperson, or an unknown bucket, gives an empty list and never everybody's plans;
 *  - the AGENCY list has as many rows as the figure, and only active assignments;
 *  - the page makes the figures clickable (only when there is something to open), and opens a
 *    report from the list on top of it.
 */

/** Records every call and answers from `returns`; anything else is an empty list / 0 / null. */
function spyDb(returns: Record<string, unknown> = {}) {
  const calls: { model: string; args: any }[] = [];
  const model = (name: string) =>
    new Proxy({}, {
      get: (_t, op: string) => (args: any) => {
        calls.push({ model: `${name}.${op}`, args });
        const key = `${name}.${op}`;
        if (key in returns) {
          const v = returns[key];
          return Promise.resolve(typeof v === 'function' ? (v as (a: any) => unknown)(args) : v);
        }
        if (op.includes('Many') || op === 'groupBy') return Promise.resolve([]);
        if (op === 'count') return Promise.resolve(0);
        return Promise.resolve(null);
      },
    });
  const db: any = new Proxy({}, { get: (_t, name: string) => model(name) });
  return { db, calls };
}

const DAY = new Date('2026-12-03T00:00:00.000Z');
const EMP = { id: 'e1', name: 'Harry', code: 'CLOSER-Harry', position: 'closer', userId: 'u1', teamId: null };
const REPORT = { id: 'r', summary: 'Met the owner' };
let n = 0;
const plan = (over: Record<string, unknown>) => ({
  id: `p${++n}`, employeeId: 'e1', planDate: DAY, planTime: null, status: 'pending', outcome: null,
  workflowTemplate: null, actionType: null, communicationType: null, plannedCommunicationType: null,
  agency: { id: 'ag1', code: 'A001', name: 'Siam Homes' }, report: null,
  ...over,
});

// Harry's day: Call 2/4, We Visit Them 0/1 - plus every other kind. The screenshot read Call 1/4: the
// second call was made and its report not written, which is a mark on the row now, not "not done".
const PLANS = [
  plan({ workflowTemplate: 'call_appointment', communicationType: 'call', status: 'done', report: REPORT }),
  plan({ workflowTemplate: 'call_appointment', communicationType: 'call' }), // recorded, report still to write: made (2026-12-08)
  plan({ workflowTemplate: 'call_appointment', plannedCommunicationType: 'call' }),
  plan({ workflowTemplate: 'call_followup' }),
  plan({ workflowTemplate: 'routine_visit' }),
  plan({ workflowTemplate: 'call_appointment', communicationType: 'text', status: 'done', report: REPORT }),
  plan({ workflowTemplate: 'call_appointment' }), // unmarked
  plan({ actionType: 'visit_us' }),
  plan({ workflowTemplate: 'bring_customer', status: 'done', report: null }), // made, report missing
  plan({ actionType: 'event' }),
  // NEGATIVE - counted nowhere, listed nowhere
  plan({ workflowTemplate: 'call_appointment', communicationType: 'call', status: 'cancelled', report: REPORT }),
  plan({ workflowTemplate: 'routine_visit', status: 'rescheduled' }),
  plan({ workflowTemplate: 'routine_visit', status: 'postponed' }),
];

const fake = () => spyDb({
  'employee.findMany': [EMP],
  'visitPlan.findMany': PLANS,
  'agencyAssignment.groupBy': [{ employeeId: 'e1', _count: { _all: 2 } }],
  'agencyAssignment.findMany': (args: any) => (args?.select?.agency
    ? [
        { id: 'as2', assignedAt: new Date('2026-11-01T03:00:00Z'), agency: { id: 'ag2', code: 'B002', name: 'Thai Legacy', level: 'B', zone: 'Pattaya', province: 'Chonburi', status: 'active', lastVisitAt: null } },
        { id: 'as1', assignedAt: new Date('2026-10-01T03:00:00Z'), agency: { id: 'ag1', code: 'A001', name: 'Siam Homes', level: 'A', zone: null, province: null, status: 'active', lastVisitAt: null } },
      ]
    : [{ agencyId: 'ag1' }, { agencyId: 'ag2' }]),
});

describe('a cell opens exactly what it counts', () => {
  it('for every bucket: rows = planned, done rows = done, read from the same table', async () => {
    const { db } = fake();
    const svc = new DashboardService(db);
    const ov: any = await svc.overview('2026-12-03', '2026-12-03');
    const split = ov.sellers.find((s: any) => s.id === 'e1').split;
    // CONTROL - the fixture really exercises the columns of the screenshot
    expect(split.call).toEqual({ done: 2, planned: 4 });
    expect(split.bringCustomer).toEqual({ done: 1, planned: 1 });
    expect(split.weVisit).toEqual({ done: 0, planned: 1 });
    for (const bucket of SELLER_ACTIVITY_BUCKETS) {
      const rows = await svc.sellerPlans('e1', bucket, '2026-12-03', '2026-12-03');
      expect({ bucket, planned: rows.length, done: rows.filter((r) => r.done).length })
        .toEqual({ bucket, planned: split[bucket].planned, done: split[bucket].done });
    }
  });

  it('both read the same planDate bounds', async () => {
    const { db, calls } = fake();
    const svc = new DashboardService(db);
    await svc.overview('2026-11-30', '2026-12-03');
    await svc.sellerPlans('e1', 'call', '2026-11-30', '2026-12-03');
    const ranges = calls.filter((c) => c.model === 'visitPlan.findMany').map((c) => c.args.where.planDate);
    const table = ranges.find((r) => r.lt); // the week query uses gte/lte, the range ones gte/lt
    const drill = ranges[ranges.length - 1];
    expect(drill).toEqual(table);
    expect(drill.gte.toISOString()).toBe('2026-11-30T00:00:00.000Z');
    expect(drill.lt.toISOString()).toBe('2026-12-04T00:00:00.000Z');
  });

  it('each row says what the list needs: date, agency, status, done, and the report summary', async () => {
    const { db } = fake();
    const rows = await new DashboardService(db).sellerPlans('e1', 'call', '2026-12-03', '2026-12-03');
    expect(rows[0]).toMatchObject({
      date: '2026-12-03', agencyId: 'ag1', agency: 'A001 Siam Homes', status: 'done', done: true,
      reportComplete: true, summary: 'Met the owner',
    });
    // a plan only of this salesperson, in the range
    expect(rows.every((r) => r.date === '2026-12-03')).toBe(true);
  });

  it('NEGATIVE - cancelled, rescheduled and postponed plans are never listed', async () => {
    const { db } = fake();
    const svc = new DashboardService(db);
    for (const bucket of SELLER_ACTIVITY_BUCKETS) {
      const rows = await svc.sellerPlans('e1', bucket, '2026-12-03', '2026-12-03');
      expect(rows.some((r) => ['cancelled', 'rescheduled', 'postponed'].includes(r.status))).toBe(false);
    }
  });

  it('NEGATIVE - no salesperson means no list, never everybody\'s plans', async () => {
    const { db, calls } = fake();
    const svc = new DashboardService(db);
    expect(await svc.sellerPlans('', 'call')).toEqual([]);
    expect(await svc.sellerPlans(undefined as never, 'call')).toEqual([]);
    expect(calls.some((c) => c.model === 'visitPlan.findMany')).toBe(false);
  });

  it('NEGATIVE - an unknown bucket, or somebody the table does not list, gives an empty list', async () => {
    const { db, calls } = fake();
    const svc = new DashboardService(db);
    expect(await svc.sellerPlans('e1', 'visitX')).toEqual([]);
    expect(await svc.sellerPlans('e-not-a-seller', 'call')).toEqual([]);
    expect(calls.some((c) => c.model === 'visitPlan.findMany')).toBe(false);
  });
});

describe('the AGENCY figure opens the agencies assigned', () => {
  it('as many rows as the figure, active assignments only, sorted by name', async () => {
    const { db, calls } = fake();
    const svc = new DashboardService(db);
    const ov: any = await svc.overview('2026-12-03', '2026-12-03');
    const rows = await svc.sellerAgencies('e1');
    expect(rows).toHaveLength(ov.sellers.find((s: any) => s.id === 'e1').agencies);
    expect(rows.map((r) => r.name)).toEqual(['Siam Homes', 'Thai Legacy']);
    const q = calls.filter((c) => c.model === 'agencyAssignment.findMany').pop()!;
    expect(q.args.where).toEqual({ isActive: true, employeeId: 'e1' });
  });

  it('NEGATIVE - no salesperson, or one the table does not list, means no list', async () => {
    const { db, calls } = fake();
    const svc = new DashboardService(db);
    expect(await svc.sellerAgencies('')).toEqual([]);
    expect(await svc.sellerAgencies('e-not-a-seller')).toEqual([]);
    expect(calls.some((c) => c.model === 'agencyAssignment.findMany' && c.args?.select?.agency)).toBe(false);
  });
});

describe('the routes and the page', () => {
  const CTL = readFileSync(join(__dirname, '..', '..', 'src', 'dashboard', 'dashboard.controller.ts'), 'utf8');
  const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(?<!:)\/\/.*$/gm, '');
  const PAGE = strip(readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'DashboardPage.tsx'), 'utf8'));
  const table = PAGE.slice(PAGE.indexOf('Seller Performance</Typography>'), PAGE.indexOf("Who&apos;s Working Today"));

  it('both routes exist, under the controller\'s own roles', () => {
    expect(CTL).toContain("@Get('seller-plans')");
    // the caller is passed on: the lists are limited to their sight (owner, 2026-12-10)
    expect(CTL).toContain('this.service.sellerPlans(employeeId, bucket, from, to, user)');
    expect(CTL).toContain("@Get('seller-agencies')");
    expect(CTL).toMatch(/@Roles\('admin', 'closer'\)\s*@Controller\('dashboard'\)/);
  });

  it('CONTROL - comments were stripped and real code survived', () => {
    expect(PAGE).toContain('export default function DashboardPage');
    expect(PAGE).not.toContain('requested 2026-12-03');
  });

  it('the AGENCY figure and every column are clickable, only when there is something to open', () => {
    expect(table).toContain('onClick={s.agencies > 0 ? () => openSellerAgencies(s) : undefined}');
    expect(table).toContain('onClick={(s.split?.[c.key]?.planned ?? 0) > 0 ? () => openSellerPlans(s, c.key, c.label) : undefined}');
    expect(table).toContain('onClick={() => openSellerPlans(s, x.bucket, EXTRA_LABEL[x.bucket])}');
  });

  it('through the app\'s one drill-down primitive, which renders a plain number when there is nowhere to go', () => {
    const fig = PAGE.slice(PAGE.indexOf('function DrillFigure('), PAGE.indexOf('\n}\n', PAGE.indexOf('function DrillFigure(')));
    expect(fig).toContain('<DrillDown onClick={onClick}');
    expect(PAGE).toContain("import DrillDown from '../components/DrillDown';");
  });

  it('the drill asks for the table\'s own range, and a row opens its report', () => {
    // the drill keeps only the seller and the bucket with the history; its rows are read when it shows
    expect(PAGE).toContain('new URLSearchParams({ employeeId: sellerOpen.seller.id, bucket: sellerOpen.bucket, from, to })');
    expect(PAGE).toContain('/dashboard/seller-plans?');
    expect(PAGE).toContain('/dashboard/seller-agencies?');
    const drill = PAGE.slice(PAGE.indexOf('<ListDialog open={!!sellerDrill}'), PAGE.indexOf('<ListDialog open={!!reportId}'));
    expect(drill).toContain('onOpen={(r) => openReport(r.id)}');
  });

  it('the report modal is rendered after the drill, so it opens on top of it', () => {
    const drill = PAGE.indexOf('<ListDialog open={!!sellerDrill}');
    const report = PAGE.indexOf('<ListDialog open={!!reportId}');
    expect(drill).toBeGreaterThan(-1);
    expect(report).toBeGreaterThan(drill);
  });
});
