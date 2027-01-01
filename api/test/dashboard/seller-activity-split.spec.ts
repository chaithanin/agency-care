import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { DashboardService } from '../../src/dashboard/dashboard.service';
import {
  SELLER_ACTIVITY_BUCKETS, SELLER_ACTIVITY_COLUMNS, callOrText, sellerActivityBucket, splitSellerActivity,
  type SellerActivitySplit, type SplitPlan,
} from '../../src/dashboard/seller-activity-split';

/**
 * Dashboard -> Seller Performance, split by kind of activity.
 *
 * Owner, 2026-11-30 (screenshot of the Dashboard): the table showed SALESPERSON | AGENCY | VISIT |
 * CALLS | STATUS, each figure "done / planned". The owner asked for the activity split by kind and
 * chose the columns: WE VISIT THEM | VISIT US | CALL | TEXT | BRING CUSTOMER.
 *
 * What was wrong: VISIT meant "every plan that is not the Call / Text workflow", so Visit Us, Bring
 * Customer, LINE follow-ups, Call Follow-ups, events and "other" plans were all reported as visits.
 * CALLS meant only the Call / Text workflow (`call_appointment`) and never said whether the rep
 * called or texted. The phone call log was never in this table.
 *
 * What this proves:
 *  - each kind of plan lands in exactly one column, by the shared vocabulary (activityKindOf);
 *  - Call vs Text comes from what was recorded; a Call / Text plan with nothing recorded is in
 *    NEITHER column (it is counted as `callTextUnmarked`, which the page shows beside the row);
 *  - nothing disappears: for every salesperson the five columns + unmarked + other add up to exactly
 *    what VISIT + CALLS counted before, done and planned - on a hand-built fixture driven through
 *    DashboardService.overview, and on every combination of template / action / type / status;
 *  - the negative cases: a cancelled / rescheduled / postponed plan counts nowhere;
 *  - done = made (2026-12-08, common/activity-progress.ts): reported, checked in, recorded or finished.
 *    The old table waited for the report AND the seller's last step, so a day's real work read as 0.
 */

/** The old table, copied from dashboard.service.ts before the split: the definition being replaced. */
function oldVisitCalls(plans: SplitPlan[]) {
  const s = { visitX: 0, visitY: 0, callX: 0, callY: 0 };
  for (const p of plans) {
    if (['cancelled', 'rescheduled', 'postponed'].includes(p.status)) continue;
    const isCall = p.workflowTemplate === 'call_appointment';
    if (isCall) { s.callY++; if (p.status === 'done' && p.report) s.callX++; }
    else { s.visitY++; if (p.status === 'done' && p.report) s.visitX++; }
  }
  return s;
}

const total = (split: SellerActivitySplit) => SELLER_ACTIVITY_BUCKETS.reduce(
  (acc, b) => ({ done: acc.done + split[b].done, planned: acc.planned + split[b].planned }), { done: 0, planned: 0 });

const R = { id: 'r' }; // a filled-in report

/** One salesperson's range, one plan of every kind the table has to place. */
const FIXTURE: (SplitPlan & { id: string; employeeId: string })[] = [
  { id: 'v1', employeeId: 'e1', status: 'done', workflowTemplate: 'routine_visit', report: R },
  { id: 'v2', employeeId: 'e1', status: 'pending', workflowTemplate: null, actionType: null, report: null }, // legacy: a site visit
  { id: 'u1', employeeId: 'e1', status: 'done', workflowTemplate: null, actionType: 'visit_us', report: R },
  { id: 'c1', employeeId: 'e1', status: 'done', workflowTemplate: 'call_appointment', communicationType: 'call', report: R },
  { id: 't1', employeeId: 'e1', status: 'done', workflowTemplate: 'call_appointment', communicationType: 'text', report: R },
  { id: 'x1', employeeId: 'e1', status: 'pending', workflowTemplate: 'call_appointment', communicationType: null, report: null },
  { id: 'c2', employeeId: 'e1', status: 'done', workflowTemplate: 'call_followup', report: R },
  { id: 't2', employeeId: 'e1', status: 'done', workflowTemplate: 'line_followup', report: null }, // made; the report is missing, which is its own mark
  { id: 'b1', employeeId: 'e1', status: 'done', workflowTemplate: 'bring_customer', report: R },
  { id: 'o1', employeeId: 'e1', status: 'done', workflowTemplate: 'event', report: R },
  { id: 'o2', employeeId: 'e1', status: 'pending', workflowTemplate: 'other', report: null },
  { id: 'x2', employeeId: 'e1', status: 'done', workflowTemplate: null, actionType: 'call', report: R }, // legacy C: call or LINE
  { id: 'n1', employeeId: 'e1', status: 'cancelled', workflowTemplate: 'call_appointment', communicationType: 'call', report: R },
  { id: 'n2', employeeId: 'e1', status: 'postponed', workflowTemplate: 'routine_visit', report: null },
  { id: 'n3', employeeId: 'e1', status: 'rescheduled', workflowTemplate: 'bring_customer', report: null },
];

/** A fake Prisma that answers only what overview() needs; the range query gets the fixture. */
function fakeDb(rangePlans: unknown[]) {
  const model = (name: string) => new Proxy({}, {
    get: (_t, op: string) => (args: any) => {
      if (name === 'employee' && op === 'findMany') {
        return Promise.resolve([
          { id: 'e1', name: 'Anna', code: 'S01', position: 'sales', userId: 'u1', teamId: null },
          { id: 'e2', name: 'Ben', code: 'S02', position: 'sales', userId: 'u2', teamId: null },
        ]);
      }
      // The seller-table query is the visitPlan.findMany that selects the report; the week query does not.
      if (name === 'visitPlan' && op === 'findMany' && args?.select?.report) return Promise.resolve(rangePlans);
      if (op.includes('Many') || op === 'groupBy') return Promise.resolve([]);
      if (op === 'count') return Promise.resolve(0);
      return Promise.resolve(null);
    },
  });
  return new Proxy({}, { get: (_t, name: string) => model(name) }) as any;
}

describe('Seller Performance split by kind of activity (owner, 2026-11-30)', () => {
  it('puts every kind of plan in its column, through the real overview()', async () => {
    const out: any = await new DashboardService(fakeDb(FIXTURE)).overview('2026-11-30', '2026-11-30');
    const anna = out.sellers.find((s: any) => s.id === 'e1');
    expect(anna.split).toEqual({
      weVisit: { done: 1, planned: 2 },
      visitUs: { done: 1, planned: 1 },
      call: { done: 2, planned: 2 },
      text: { done: 2, planned: 2 },
      bringCustomer: { done: 1, planned: 1 },
      callTextUnmarked: { done: 1, planned: 2 },
      other: { done: 1, planned: 2 },
    });
    // a salesperson with no plans gets zeros, not a missing object
    const ben = out.sellers.find((s: any) => s.id === 'e2');
    expect(total(ben.split)).toEqual({ done: 0, planned: 0 });
  });

  it('nothing disappears: the new figures add up to the old VISIT + CALLS, done and planned', async () => {
    const out: any = await new DashboardService(fakeDb(FIXTURE)).overview('2026-11-30', '2026-11-30');
    const anna = out.sellers.find((s: any) => s.id === 'e1');
    const old = oldVisitCalls(FIXTURE);
    expect(old).toEqual({ visitX: 6, visitY: 9, callX: 2, callY: 3 });
    // the response still carries the old figures, unchanged
    expect({ visitX: anna.visitX, visitY: anna.visitY, callX: anna.callX, callY: anna.callY }).toEqual(old);
    expect(total(anna.split).planned).toBe(old.visitY + old.callY);
    // done: what the old table had, and the LINE follow-up that was made without a report
    expect(total(anna.split).done).toBe(old.visitX + old.callX + 1);
  });

  it('holds on every combination of template, action, recorded type, status and report', () => {
    const templates = [null, 'routine_visit', 'visit_agency', 'onboarding', 'training', 'call_appointment', 'call_followup',
      'line_followup', 'visit_us', 'bring_customer', 'event', 'other', 'something_new'];
    const actions = [null, 'call', 'CALL', 'line', 'visit', 'visit_us', 'bring_customer', 'event', 'other', 'Sign contract'];
    const types = [null, 'call', 'text', 'Call', ''];
    const statuses = ['pending', 'done', 'checked_in', 'missed', 'cancelled', 'rescheduled', 'postponed'];
    const plans: SplitPlan[] = [];
    for (const workflowTemplate of templates) for (const actionType of actions) for (const communicationType of types)
      for (const status of statuses) for (const report of [null, R]) plans.push({ workflowTemplate, actionType, communicationType, status, report });
    const old = oldVisitCalls(plans);
    expect(old.visitY + old.callY).toBeGreaterThan(0);
    const sum = total(splitSellerActivity(plans));
    expect(sum.planned).toBe(old.visitY + old.callY);
    // done: reported, recorded or finished, whatever the plan's last step says; never a cancelled plan
    expect(sum.done).toBe(plans.filter((p) => (p.report || p.communicationType || p.status === 'done')
      && !['cancelled', 'rescheduled', 'postponed'].includes(p.status)).length);
    expect(sum.done).toBeGreaterThan(old.visitX + old.callX);
    // and each plan is in exactly one bucket
    for (const p of plans) expect(SELLER_ACTIVITY_BUCKETS).toContain(sellerActivityBucket(p));
  });

  describe('Call vs Text', () => {
    it('reads what was recorded', () => {
      expect(sellerActivityBucket({ status: 'done', workflowTemplate: 'call_appointment', communicationType: 'call' })).toBe('call');
      expect(sellerActivityBucket({ status: 'done', workflowTemplate: 'call_appointment', communicationType: 'text' })).toBe('text');
    });

    it('a Call / Text with nothing recorded is in NEITHER column', () => {
      const split = splitSellerActivity([{ status: 'pending', workflowTemplate: 'call_appointment' }]);
      expect(split.call).toEqual({ done: 0, planned: 0 });
      expect(split.text).toEqual({ done: 0, planned: 0 });
      expect(split.callTextUnmarked).toEqual({ done: 0, planned: 1 });
    });

    it('a legacy "call" action (the Matrix C, phone or LINE) is not guessed either', () => {
      expect(sellerActivityBucket({ status: 'done', actionType: 'call', report: R })).toBe('callTextUnmarked');
    });

    it('a LINE follow-up is a text; a Call Follow-up is a call', () => {
      expect(sellerActivityBucket({ status: 'pending', workflowTemplate: 'line_followup' })).toBe('text');
      expect(sellerActivityBucket({ status: 'pending', actionType: 'line' })).toBe('text');
      expect(sellerActivityBucket({ status: 'pending', workflowTemplate: 'call_followup' })).toBe('call');
    });

    it('a plan-time choice is used until the rep records what happened, which then wins', () => {
      expect(callOrText({ status: 'pending', workflowTemplate: 'call_appointment', plannedCommunicationType: 'text' })).toBe('text');
      expect(callOrText({ status: 'done', workflowTemplate: 'call_appointment', plannedCommunicationType: 'text', communicationType: 'call' })).toBe('call');
    });
  });

  it('the negative cases: cancelled / rescheduled / postponed count nowhere; done without a report is done', () => {
    const split = splitSellerActivity([
      { status: 'cancelled', workflowTemplate: 'call_appointment', communicationType: 'call', report: R },
      { status: 'rescheduled', workflowTemplate: 'routine_visit' },
      { status: 'postponed', workflowTemplate: 'bring_customer' },
      { status: 'done', workflowTemplate: 'routine_visit', report: null },
    ]);
    expect(total(split)).toEqual({ done: 1, planned: 1 });
    expect(split.weVisit).toEqual({ done: 1, planned: 1 });
    expect(splitSellerActivity([{ status: 'pending', workflowTemplate: 'routine_visit', checkin: { id: 'c' } }]).weVisit).toEqual({ done: 1, planned: 1 });
    expect(splitSellerActivity([{ status: 'pending', workflowTemplate: 'routine_visit' }]).weVisit).toEqual({ done: 0, planned: 1 });
  });

  describe('the page', () => {
    const src = readFileSync(join(__dirname, '../../../web/src/pages/DashboardPage.tsx'), 'utf8');
    const table = src.slice(src.indexOf('Seller Performance</Typography>'), src.indexOf("Who&apos;s Working Today"));

    it('shows the five columns in the owner\'s order, from the same keys the api sends', () => {
      const labels = ['We Visit Them', 'Visit Us', 'Call', 'Text', 'Bring Customer'];
      const cols = src.slice(src.indexOf('const SELLER_COLUMNS'), src.indexOf('const pair'));
      const keys = [...cols.matchAll(/key: '(\w+)', label: '([^']+)'/g)];
      expect(keys.map((m) => m[2])).toEqual(labels);
      expect(keys.map((m) => m[1])).toEqual([...SELLER_ACTIVITY_COLUMNS]);
    });

    it('no longer has the Visit / Calls pair', () => {
      expect(table).not.toMatch(/>Visit<\/TableCell>|>Calls<\/TableCell>/);
      expect(table).not.toMatch(/visitX|callX/);
    });

    it('says the period and shows what has no column, and scrolls sideways when narrow', () => {
      expect(table).toMatch(/Done \/ planned ·/);
      expect(src).toMatch(/not yet marked call or text/);
      expect(table).toMatch(/sellerExtras\(s\)/);
      expect(table).toMatch(/overflowX: 'auto'/);
      expect(table).toMatch(/minWidth: (showSold \? \d+ : )?\d+/);
      // + Salesperson, Agency, Status, and Sold (owner, 2026-12-28) and Holding (owner, 2026-12-30) when
      // the account may see units sold
      expect(table).toMatch(/colSpan=\{SELLER_COLUMNS\.length \+ \(showSold \? 5 : 3\)\}/);
    });
  });
});
