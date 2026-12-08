import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ACTIVITY_KINDS, activityFigures, activityTodayWhere, callLine, callWritten, mayReadCall,
} from '../../src/dashboard/activity-today.rules';
import { DashboardService } from '../../src/dashboard/dashboard.service';
import { officeVisitProgress } from '../../src/common/office-visit-progress';

/**
 * Dashboard -> Total Salespeople Activity Today (2026-12-08, over "2 / 50 / 12 / 64": "make this
 * interactive, if we click the data it opens the data, so we can see the report of the seller").
 *
 * What these tests hold:
 *  - the list behind a number is read with the very condition the number was counted with, with and
 *    without the team / seller filter, so it has as many rows; and the four numbers are the total;
 *  - the same for the tiles of Plan vs Actual and for the two agency figures;
 *  - each row has the seller's words, and a phone call gets the report of the same seller's call to the
 *    same agency that day, and nobody else's;
 *  - a team lead, whom the Calls page shows their own calls only, is told nothing more here.
 */
const NOW = new Date('2026-12-08T05:00:00.000Z'); // Tuesday noon in Bangkok
beforeAll(() => { jest.useFakeTimers({ now: NOW }); });
afterAll(() => { jest.useRealTimers(); });

const DAY = new Date('2026-12-08T00:00:00.000Z');
const at = (h: number) => new Date(Date.UTC(2026, 11, 8, h));
const MANAGER = { id: 'u-m', role: 'manager' } as never;
const CLOSER = { id: 'u-c', role: 'closer' } as never;

let n = 0;
const plan = (over: Record<string, unknown> = {}) => ({
  id: `p${++n}`, planDate: DAY, planTime: null, status: 'pending', outcome: null, workflowTemplate: 'call_appointment', actionType: null,
  purpose: [], requestDetails: null, communicationType: null, plannedCommunicationType: null, checkin: null, report: null,
  note: null, outcomeNote: null, callNote: null, checkinSkippedReason: null,
  agency: { id: 'ag1', code: 'A001', name: 'Siam Homes' }, employee: { id: 'e1', name: 'Phak' }, ...over,
});
const call = (over: Record<string, unknown> = {}) => ({
  id: `c${++n}`, employeeId: 'e1', agencyId: 'ag1', direction: 'outbound', fromNumber: '1', toNumber: '0812345678', contactName: 'Khun A',
  deviceName: 'Phak phone', status: 'completed', startedAt: at(3), durationSec: 125, summary: null, followUp: null, createdAt: at(4), ...over,
});

const CALL_PLAN = plan({ communicationType: 'call', status: 'done', report: { id: 'r1', summary: 'They want the new price list' } });
const TEXT_PLAN = plan({ communicationType: 'text', communicationAt: at(2), report: { id: 'r2', summary: 'Sent the brochure' } });
const VISIT_PLAN = plan({ workflowTemplate: 'routine_visit', checkin: { id: 'ci1' } });
const CALLS = [call(), call({ agencyId: 'ag2', startedAt: at(1) }), call({ employeeId: 'e9', status: 'missed', direction: 'inbound', fromNumber: '0899999999', durationSec: 0, startedAt: null })];
const WEEK = [
  CALL_PLAN, TEXT_PLAN, VISIT_PLAN, plan(), plan({ status: 'cancelled' }), plan({ status: 'postponed' }),
  plan({ status: 'done', outcome: 'agency_closed', checkin: { id: 'ci2' } }),
];

const AGENCIES = [
  { id: 'ag1', code: 'A001', name: 'Siam Homes', level: 'A', zone: 'Pattaya', province: 'Chonburi', status: 'active', lastVisitAt: null },
  { id: 'ag2', code: 'B002', name: 'Thai Legacy', level: 'B', zone: null, province: null, status: 'active', lastVisitAt: null },
];
const ASSIGNED = [
  { agencyId: 'ag1', agency: AGENCIES[0], employee: { name: 'Phak' } },
  { agencyId: 'ag1', agency: AGENCIES[0], employee: { name: 'Anna' } },
];

/** Answers by table, and keeps every `where` it was asked with. */
function fakeDb() {
  const asked: { model: string; op: string; args: any }[] = [];
  const answer: Record<string, (args: any) => unknown> = {
    'employee.findMany': (a) => [{ id: 'e1', name: 'Phak', code: 'S1', position: 'sale', userId: 'u1', teamId: 't1' }, { id: 'e9', name: 'Anna', code: 'S9', position: 'sale', userId: 'u9', teamId: 't2' }]
      .filter((e) => !a.where?.id?.in || a.where.id.in.includes(e.id)),
    'employee.findFirst': () => ({ id: 'e9' }),
    'visitCheckin.findMany': () => [{ id: 'ci1', checkinAt: at(0), employee: { name: 'Phak' }, visitPlan: VISIT_PLAN }],
    'visitCheckin.count': () => 1,
    'callHistory.findMany': () => CALLS,
    'callHistory.count': () => CALLS.length,
    'visitPlan.findMany': (a) => (a.where.communicationAt ? [TEXT_PLAN] : a.where.communicationType === 'call' ? [CALL_PLAN] : WEEK),
    'visitPlan.count': () => 1,
    'officeVisit.findMany': () => [{
      id: 'ov1', visitAt: at(4), customerName: 'Miss Irina', agencyId: 'ag1', newAgencyName: null, purpose: 'agency_appointment,buy_condo',
      status: 'checked_in', saleId: 'u1', saleIds: [], note: null, result: null, nextAction: null, feedback: null,
    }],
    'officeVisit.count': () => 1,
    'user.findMany': () => [{ id: 'u1', name: 'Phak' }],
    'agency.findMany': () => AGENCIES,
    'agency.count': () => AGENCIES.length,
    'agencyAssignment.findMany': () => ASSIGNED,
  };
  const db: any = new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, op: string) => (args: any) => {
        asked.push({ model, op, args });
        const f = answer[`${model}.${op}`];
        return Promise.resolve(f ? f(args) : op === 'count' ? 0 : op.startsWith('find') && op.endsWith('Many') || op === 'groupBy' ? [] : null);
      },
    }),
  });
  const where = (model: string, op: string, pick: (w: any) => boolean = () => true) =>
    asked.filter((x) => x.model === model && x.op === op).map((x) => x.args.where).filter(pick);
  return { db, where };
}

describe('a number and its list are one condition', () => {
  for (const [name, team] of [['everybody', undefined], ['one team', 't1']] as const) {
    it(`check-ins, calls, texts and office visits: ${name}`, async () => {
      const { db, where } = fakeDb();
      const svc = new DashboardService(db);
      const ov: any = await svc.overview(undefined, undefined, team);
      const rows = await svc.activityToday(MANAGER, undefined, team);
      const pairs: [string, (w: any) => boolean][] = [
        ['visitCheckin', () => true], ['callHistory', () => true], ['officeVisit', () => true], ['visitPlan', (w) => !!w.communicationAt],
      ];
      for (const [model, pick] of pairs) {
        const counted = where(model, 'count', pick);
        expect(counted).toHaveLength(1);
        expect(where(model, 'findMany', pick)).toEqual(counted);
      }
      expect(where('visitCheckin', 'count')[0].employeeId).toEqual(team ? { in: ['e1'] } : undefined);
      expect(rows).toHaveLength(ov.activity.total);
      expect(ov.activity).toEqual({ visitAgency: 1, calls: 3, texts: 1, callText: 4, officeVisit: 1, total: 6 });
    });
  }

  it('each number opens its own kind, and the kinds together are the total', async () => {
    const svc = new DashboardService(fakeDb().db);
    const ov: any = await svc.overview();
    const size = async (k?: string) => (await svc.activityToday(MANAGER, k)).length;
    expect([await size('visit'), await size('call'), await size('text'), await size('office')])
      .toEqual([ov.activity.visitAgency, ov.activity.calls, ov.activity.texts, ov.activity.officeVisit]);
    expect(activityFigures({ visit: 2, call: 47, text: 3, office: 12 })).toMatchObject({ callText: 50, total: 64 });
    expect(ACTIVITY_KINDS).toHaveLength(4);
  });

  it('Plan vs Actual: every tile opens as many plans as it shows', async () => {
    const { db, where } = fakeDb();
    const svc = new DashboardService(db);
    const { weekPlan }: any = await svc.overview();
    for (const [bucket, figure] of [['planned', 'planned'], ['visited', 'visitedSuccessfully'], ['unable', 'unableToComplete'], ['made', 'made']]) {
      expect({ bucket, n: (await svc.planList(bucket)).length }).toEqual({ bucket, n: weekPlan[figure] });
    }
    expect(weekPlan).toEqual({ planned: 7, made: 4, visitedSuccessfully: 3, unableToComplete: 2, completionPct: 57 });
    // the same week, Sunday to today, for the tile and for each of the four lists
    const weeks = where('visitPlan', 'findMany', (w) => !!w.planDate?.lte);
    expect(weeks).toHaveLength(5);
    for (const w of weeks) expect(w).toEqual({ planDate: { gte: new Date('2026-12-06T00:00:00.000Z'), lte: DAY } });
  });

  it('the agency figures: assigned counts an agency once, active counts the unassigned too', async () => {
    const svc = new DashboardService(fakeDb().db);
    const { totals }: any = await svc.overview();
    const assigned = await svc.agencyList('assigned');
    const active = await svc.agencyList('active');
    expect([assigned.length, active.length]).toEqual([totals.assignedAgencies, totals.activeAgencies]);
    expect(assigned).toMatchObject([{ id: 'ag1', name: 'Siam Homes', sellers: ['Anna', 'Phak'] }]);
    expect(active.map((a) => [a.id, a.sellers])).toEqual([['ag1', ['Anna', 'Phak']], ['ag2', []]]);
  });
});

describe('what a row says', () => {
  it('newest first, each with its kind, its time in Bangkok, the category, the words and the mark', async () => {
    const rows = await new DashboardService(fakeDb().db).activityToday(MANAGER);
    expect(rows.map((r) => [r.kind, r.time])).toEqual([
      ['call', '11:00'], ['office', '11:00'], ['call', '10:00'], ['text', '09:00'], ['call', '08:00'], ['visit', '07:00'],
    ]);
    expect(rows.find((r) => r.kind === 'visit')).toMatchObject({ type: 'We Visit the Agency Office', reportState: 'missing', planId: VISIT_PLAN.id, agencyId: 'ag1' });
    expect(rows.find((r) => r.kind === 'text')).toMatchObject({ type: 'Text Agency', written: 'Sent the brochure', reportState: 'written' });
    expect(rows.find((r) => r.kind === 'office')).toMatchObject({ recipient: 'Miss Irina', purpose: 'Buy condo', seller: 'Phak', reportState: 'missing', officeVisitId: 'ov1' });
  });

  it('a phone call has the report of the same seller and agency; another agency or seller has none', async () => {
    const rows = await new DashboardService(fakeDb().db).activityToday(MANAGER, 'call');
    const by = (id: string) => rows.find((r) => r.id === id)!;
    expect(by(CALLS[0].id)).toMatchObject({ written: 'They want the new price list', planId: CALL_PLAN.id, details: 'Outgoing · 2 min 05 s', recipient: 'Khun A · 0812345678' });
    expect(by(CALLS[1].id)).toMatchObject({ written: null, planId: null });
    expect(by(CALLS[1].id).reportState).toBeUndefined();
    expect(by(CALLS[2].id)).toMatchObject({ seller: 'Anna', details: 'Incoming · missed', written: null, recipient: 'Khun A · 0899999999' });
  });

  it('a team lead gets every call of the number, and who was on the line only for their own', async () => {
    const rows = await new DashboardService(fakeDb().db).activityToday(CLOSER, 'call');
    expect(rows).toHaveLength(CALLS.length);
    for (const r of rows) {
      const own = r.seller === 'Anna';
      expect(!!r.restricted).toBe(!own);
      expect(!!r.recipient).toBe(own);
    }
  });
});

describe('the small rules', () => {
  it('a call reads as a person would say it', () => {
    expect(callLine({ direction: 'outbound', status: 'completed', durationSec: 42 })).toBe('Outgoing · 42 s');
    expect(callLine({ direction: 'inbound', status: 'completed', durationSec: null })).toBe('Incoming');
    expect(callWritten({ summary: ' Wants a call ', followUp: 'Friday' })).toBe('Wants a call\nFollow-up: Friday');
    expect(callWritten({ summary: null, followUp: ' ' })).toBeNull();
  });

  it('nobody reads a call by having no employee record', () => {
    expect(mayReadCall({ everything: false, employeeId: null }, { employeeId: null })).toBe(false);
    expect(mayReadCall({ everything: true, employeeId: null }, { employeeId: null })).toBe(true);
  });

  it('a text whose plan was cancelled or moved is not counted', () => {
    expect(activityTodayWhere({ start: at(0), endExclusive: at(1) }, null).text.status).toEqual({ notIn: ['cancelled', 'rescheduled', 'postponed'] });
  });

  it('an office visit: completed is written, half written is unfinished, silence is missing, later is waiting', () => {
    const v = { status: 'checked_in', visitAt: at(1) };
    expect(officeVisitProgress({ ...v, status: 'completed' }, NOW)).toEqual({ reportState: 'written', unfinished: false });
    expect(officeVisitProgress({ ...v, note: 'Asked for the price' }, NOW)).toEqual({ reportState: 'written', unfinished: true });
    expect(officeVisitProgress({ ...v, note: '  ' }, NOW)).toEqual({ reportState: 'missing', unfinished: false });
    expect(officeVisitProgress({ ...v, visitAt: at(9) }, NOW)).toEqual({ reportState: 'waiting', unfinished: false });
  });

  it('the routes stay under the Dashboard\'s own roles and take the reader from the token', () => {
    const ctl = readFileSync(join(__dirname, '..', '..', 'src', 'dashboard', 'dashboard.controller.ts'), 'utf8');
    expect(ctl).toMatch(/@Roles\('admin', 'closer'\)\s*@Controller\('dashboard'\)/);
    expect(ctl).toMatch(/@Get\('activity-today'\)\s*activityToday\(\s*@CurrentUser\(\) user: RequestUser,/);
    expect(ctl).toMatch(/@Get\('new-leads'\)\s*newLeads\(\s*@CurrentUser\(\) user: RequestUser,/);
  });
});
