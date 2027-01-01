import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  MISSED_CALL_STATUSES, TARGET_KEYS, achievement, cleanTarget, daysInMonth, dealMoveOf, eachDay, latestMovePerDeal, mangoSellerUsers,
  monthElapsedShare, monthEndOf, monthOf, monthStartOf, moveStands, targetAsOf, targetFigure, targetPace, teamTarget,
} from '../../src/manager-report/manager-report.rules';
import { ManagerReportService } from '../../src/manager-report/manager-report.service';
import { RoomSalesService } from '../../src/work-ledger/room-sales.service';
import { WorkLedgerService } from '../../src/work-ledger/work-ledger.service';
import { MangoSaleRow } from '../../src/integrations/mango-re/mango-sales.rules';
import { buildCandidateIndex, resolveSeller } from '../../src/deals/seller-link.rules';

/**
 * Owner, 2026-12-05, with screenshots of CRM 360°, Reports and Daily Planning Compliance:
 *   "make this new page as ... manager report ... big and clear letters describing the day full
 *    reporting from each department, sales, agency, marketing ... if we click we can see the data"
 *   "option to add target for sales target, agency visit target, call target, and the performance of
 *    sellers once we set up the target it can calculate for the summary reports"
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const SCHEMA = readFileSync(join(__dirname, '..', '..', 'prisma', 'schema.prisma'), 'utf8');

describe('which month a target belongs to', () => {
  it('a range is measured against the month it ends in', () => {
    expect(monthOf('2026-12-06')).toBe('2026-12');
    expect(monthStartOf('2026-12-06')).toBe('2026-12-01');
    expect(monthEndOf('2026-12-06')).toBe('2026-12-31');
    expect(monthEndOf('2028-02-10')).toBe('2028-02-29'); // a leap year
    expect(daysInMonth('2026-11-15')).toBe(30);
  });

  it('the share of the month gone by counts the day itself', () => {
    expect(monthElapsedShare('2026-11-15')).toBe(0.5);
    expect(monthElapsedShare('2026-11-30')).toBe(1);
  });

  it('"This Month" is judged as of today, not as of the 31st that has not come', () => {
    expect(targetAsOf('2026-12-31', '2026-12-06')).toBe('2026-12-06');
    expect(targetAsOf('2026-12-06', '2026-12-06')).toBe('2026-12-06');
    expect(targetAsOf('2026-11-30', '2026-12-06')).toBe('2026-11-30'); // last month: the whole month
    expect(targetAsOf('2027-01-31', '2026-12-06')).toBe('2027-01-31'); // a month still ahead keeps its day
  });
});

describe('how far a seller is against a target', () => {
  it('no target is no percentage, not 0%', () => {
    expect(achievement(5, null)).toBeNull();
    expect(achievement(5, 0)).toBeNull();
    expect(achievement(5, 20)).toBe(25);
  });

  it('on track means at or above the share of the month gone by', () => {
    // 15 November = half the month: 10 of 20 is on track, 9 is behind
    expect(targetPace(10, 20, '2026-11-15')).toBe('on_track');
    expect(targetPace(9, 20, '2026-11-15')).toBe('behind');
    expect(targetPace(20, 20, '2026-11-15')).toBe('met');
    expect(targetPace(3, null, '2026-11-15')).toBe('no_target');
    // the month is over: anything short of the target is behind
    expect(targetPace(19, 20, '2026-11-30')).toBe('behind');
  });

  it('says what is expected by the day, so the target has a meaning before the month is over', () => {
    expect(targetFigure(5, 24, '2026-12-08')).toEqual({ actual: 5, target: 24, pct: 21, pace: 'behind', expected: 6 });
    expect(targetFigure(6, 24, '2026-12-08').pace).toBe('on_track');
    expect(targetFigure(3, 24, '2026-12-31').expected).toBe(24);
    expect(targetFigure(0, 2, '2026-12-01').expected).toBe(1); // never "0 expected" beside "behind"
    expect(targetFigure(3, null, '2026-12-08')).toEqual({ actual: 3, target: null, pct: null, pace: 'no_target', expected: null });
  });

  it("a team's target is the one set for the team, otherwise the sum of its sellers'", () => {
    expect(teamTarget(100, [24, 24])).toEqual({ target: 100, from: 'team' });
    expect(teamTarget(0, [24, 24])).toEqual({ target: 0, from: 'team' }); // set to nothing is set
    expect(teamTarget(null, [24, null, 24, undefined])).toEqual({ target: 48, from: 'sellers' });
    expect(teamTarget(undefined, [null])).toEqual({ target: null, from: null });
  });
});

describe('what a deal stage change means on the report', () => {
  const won = new Set(['completed']);
  const lost = new Set(['cancelled']);

  it('won and lost come from the deal stage table', () => {
    expect(dealMoveOf('completed', null, won, lost)).toBe('closed');
    expect(dealMoveOf('cancelled', null, won, lost)).toBe('cancelled');
  });

  it('booked and holding come from the shared Holding rule, legacy stages included', () => {
    expect(dealMoveOf('holding_reservation', 'reservation', won, lost)).toBe('reservation');
    expect(dealMoveOf('holding_reservation', 'holding', won, lost)).toBe('holding');
    expect(dealMoveOf('holding_reservation', null, won, lost)).toBe('holding'); // unsorted sits with holding
    expect(dealMoveOf('reserve', null, won, lost)).toBe('reservation');
    expect(dealMoveOf('holding', null, won, lost)).toBe('holding');
  });

  it('any other stage is not one of the four moves', () => {
    expect(dealMoveOf('lead', null, won, lost)).toBeNull();
    expect(dealMoveOf(null, null, won, lost)).toBeNull();
  });

  it('a deal that moved twice the same way is one deal, shown at its latest change', () => {
    const rows = latestMovePerDeal([
      { bookingId: 'a', move: 'holding' as const, changedAt: new Date('2026-12-01T03:00:00Z') },
      { bookingId: 'a', move: 'holding' as const, changedAt: new Date('2026-12-03T03:00:00Z') },
      { bookingId: 'a', move: 'closed' as const, changedAt: new Date('2026-12-04T03:00:00Z') },
      { bookingId: 'b', move: 'holding' as const, changedAt: new Date('2026-12-02T03:00:00Z') },
    ]);
    expect(rows.map((r) => `${r.bookingId}:${r.move}:${r.changedAt.toISOString().slice(0, 10)}`))
      .toEqual(['a:closed:2026-12-04', 'a:holding:2026-12-03', 'b:holding:2026-12-02']);
  });
});

describe('a close or a cancellation that was undone', () => {
  const won = new Set(['completed']);
  const lost = new Set(['cancelled']);

  it('closed and cancelled two minutes later is not a closed deal', () => {
    expect(moveStands('closed', 'cancelled', won, lost)).toBe(false);
    expect(moveStands('cancelled', 'cancelled', won, lost)).toBe(true);
    expect(moveStands('closed', 'completed', won, lost)).toBe(true);
    expect(moveStands('cancelled', 'open', won, lost)).toBe(false); // reopened
  });

  it('a move into Reservation or Holding happened, wherever the deal is now', () => {
    expect(moveStands('reservation', 'completed', won, lost)).toBe(true);
    expect(moveStands('holding', 'cancelled', won, lost)).toBe(true);
  });
});

const mangoSale = (over: Partial<MangoSaleRow>): MangoSaleRow => ({
  maincode: 'MG1', docno: 'D1', bookNumber: 'B1', contractNumber: null, projectCode: 'P', projectName: 'Love It', unitCode: 'U1',
  room: '818', building: 'D', roomType: null, customerCode: null, customerName: 'Buyer', saleCode: 'S1', saleName: null,
  bookDate: null, contractDate: null, transferDate: null, cancelDate: null, cancelled: false, amount: 0, discount: 0, netAmount: 0, ...over,
});

describe('whose sale a Mango room is', () => {
  const index = buildCandidateIndex([{ id: 'u-thomas', name: 'Thomas' }, { id: 'u-anna', name: 'Anna' }]);
  const resolve = (name: string | null) => ({ userId: resolveSeller(name, index).userId, userName: null });

  it('every spelling of one seller is one person, found by the nickname only the longest carries', () => {
    const rows = [mangoSale({ saleName: 'MR  ROTHERHAM T' }), mangoSale({ saleName: 'MR  ROTHERHAM T (THOMAS)' })];
    const users = mangoSellerUsers(rows, resolve);
    expect([...users.values()]).toEqual(['u-thomas']);
    expect(users.get('rotherham t')).toBe('u-thomas');
  });
});

/**
 * Found on the canary against real data, 2026-12-07: the report showed 6 closed deals at 0 baht while
 * CRM 360 showed 1 at 3.40M (Mango), and November's phone log read 1,000 of 3,005 calls because a
 * total was the length of a capped list.
 */
describe('the figures, from the service', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });

  /** A database that answers every read with nothing, except the ones a test gives. */
  const db = (answers: Record<string, unknown>) => new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, op: string) => async () => answers[`${model}.${op}`] ?? (op === 'findFirst' || op === 'findUnique' ? null : op === 'count' ? 0 : []),
    }),
  });
  const seller = { id: 'e-thomas', name: 'Thomas', code: 'S1', position: 'sales', userId: 'u-thomas', photoUrl: null, user: null };
  const bangkok = (day: string) => new Date(`${day}T00:00:00+07:00`);
  const moved = (bookingId: string, newStage: string, at: string) => ({ bookingId, newStage, newSubStatus: null, changedAt: new Date(at), reason: null });
  const deal = (id: string, status: string, over = {}) => ({ id, status, customerName: id, interestedProjects: [], unitCount: 1, sellingPrice: 0, discount: 0, saleId: 'u-thomas', ...over });
  // The reader is a manager ({ role: 'manager' }): since the owner's 2026-12-10 rule anybody else reads
  // only their own report or their team's (manager-report.service.ts `reachFor`).
  const build = (answers: Record<string, unknown>) => {
    const index = buildCandidateIndex([{ id: 'u-thomas', name: 'Thomas' }]);
    const links = { resolver: async () => ({ index, links: new Map() }), resolve: (n: string, r: { index: typeof index }) => resolveSeller(n, r.index) };
    const prisma = db({
      'employee.findMany': [seller], 'user.findMany': [{ id: 'u-thomas', name: 'Thomas' }],
      'dealStage.findMany': [{ key: 'completed', isWon: true, isLost: false }, { key: 'cancelled', isWon: false, isLost: true }], ...answers,
    }) as never;
    const rooms = new RoomSalesService(prisma, links as never, booking as never, { matchAgencies: async () => new Map([['siam homes', { id: 'a1', name: 'Siam Homes' }]]) } as never);
    const ledger = new WorkLedgerService(prisma, rooms, {} as never);
    return new ManagerReportService(prisma, { daily: async () => null } as never, { team: async () => [] } as never, ledger);
  };
  /** The Booking system: one room on hold and one reservation given up. */
  const bookingRoom = { project: 'Love It', building: 'D', room: '818', state: 'on_hold', status: 'Hold', size: 32.5, type: '1BR', price: 3_000_000, seller: 'Thomas', agency: 'Siam Homes', since: '2026-11-12T03:00:00Z', url: null };
  const booking = {
    rooms: async () => ({ connected: true, error: null, readAt: '2026-11-30T00:00:00Z', rows: [bookingRoom] }),
    moves: async () => ({ connected: true, error: null, readAt: '2026-11-30T00:00:00Z', rows: [
      { ...bookingRoom, id: 'm1', room: '819', move: 'reservation_cancelled', at: '2026-11-15T03:00:00Z', to: 'Available' },
    ] }),
  };
  const board = {
    'leadStatusHistory.findMany': [moved('kept', 'completed', '2026-11-10T03:00:00Z'), moved('undone', 'completed', '2026-11-11T03:00:00Z'), moved('undone', 'cancelled', '2026-11-11T03:02:00Z')],
    'booking.findMany': [deal('kept', 'completed', { sellingPrice: 900_000 }), deal('undone', 'cancelled', { sellingPrice: 700_000 })],
  };
  const november = { from: '2026-11-01', to: '2026-11-30' };

  it('sold, cancelled and the sales target come from Mango by book date, not from the board', async () => {
    process.env.MANGO_USER = 'x'; process.env.MANGO_PASS = 'x';
    const report = await build({
      ...board,
      'kpiTarget.findMany': [{ employeeId: 'e-thomas', salesTarget: 6_800_000, visitTarget: null, callTarget: null }],
      'mangoSale.findMany': [
        mangoSale({ docno: 'A', saleName: 'MR ROTHERHAM T (THOMAS)', bookDate: bangkok('2026-11-01'), netAmount: 3_400_000 }),
        mangoSale({ docno: 'B', saleName: 'MS SOMEBODY ELSE', bookDate: bangkok('2026-11-30'), netAmount: 1_000_000 }),
        mangoSale({ docno: 'C', saleName: 'MR ROTHERHAM T', bookDate: bangkok('2026-10-31'), netAmount: 9 }), // October
        mangoSale({ docno: 'D', saleName: 'MR ROTHERHAM T', bookDate: bangkok('2026-12-01'), netAmount: 9 }), // December
        mangoSale({ docno: 'E', saleName: 'MR ROTHERHAM T', bookDate: bangkok('2026-11-05'), cancelDate: bangkok('2026-11-20'), cancelled: true, netAmount: 2_000_000 }),
      ],
    }).report({ id: 'boss', role: 'manager' } as never, november);

    expect(report.incomplete).toBe(false);
    expect(report.sales.source).toBe('mango');
    expect(report.sales.sold).toEqual({ units: 2, value: 4_400_000 });
    expect(report.sales.cancelled).toEqual({ units: 1, value: 2_000_000 });
    expect(report.sales.rows.map((r) => `${r.date} ${r.state} ${r.seller}`)).toEqual([
      '2026-11-30 sold MS SOMEBODY ELSE', '2026-11-20 cancelled Thomas', '2026-11-15 reservation_cancelled Thomas', '2026-11-01 sold Thomas',
    ]);
    // "which unit we sold, holding, cancel reservation, and by which seller, project, room, size, price"
    expect(report.sales.rows.find((r) => r.state === 'sold' && r.seller === 'Thomas')).toMatchObject({ project: 'Love It', room: 'D · 818', size: 32.5, value: 3_400_000, agency: 'Siam Homes' });
    expect(report.sales).toMatchObject({ givenUp: { units: 1 }, now: { onHold: { units: 1, value: 3_000_000 }, reserved: { units: 0 } }, booking: { connected: true, error: null }, latest: [] });
    expect(report.sales.now.rows[0]).toMatchObject({ project: 'Love It', room: 'D · 818', size: 32.5, value: 3_000_000, seller: 'Thomas', agencyId: 'a1' });
    expect(report.sellers[0].month.sales).toMatchObject({ actual: 3_400_000, target: 6_800_000, pct: 50, units: 1 });
    expect(report.targets.sales.actual).toBe(4_400_000); // the team: the seller and the rest
    expect(report.targets.salesOther).toEqual({ units: 1, value: 1_000_000, names: ['MS SOMEBODY ELSE'] });
    // the board keeps its own section, and a close that was undone is not a closed deal there either
    expect(report.deals.closed).toEqual({ deals: 1, units: 1, value: 900_000 });
    expect(report.deals.cancelled.deals).toBe(1);
  });

  it("one person's report holds that person's rooms only", async () => {
    process.env.MANGO_USER = 'x'; process.env.MANGO_PASS = 'x';
    const report = await build({
      'mangoSale.findMany': [
        mangoSale({ docno: 'A', saleName: 'MR ROTHERHAM T (THOMAS)', bookDate: bangkok('2026-11-02'), netAmount: 3_400_000 }),
        mangoSale({ docno: 'B', saleName: 'MS SOMEBODY ELSE', bookDate: bangkok('2026-11-03'), netAmount: 1_000_000 }),
      ],
    }).report({ id: 'boss', role: 'manager' } as never, { ...november, employeeId: 'e-thomas' });
    expect(report.sales.sold).toEqual({ units: 1, value: 3_400_000 });
    expect(report.targets.sales.actual).toBe(3_400_000);
    expect(report.targets.salesOther).toBeNull();
  });

  it('without Mango, the deals closed on the board and still closed are the sales', async () => {
    delete process.env.MANGO_USER; delete process.env.MANGO_PASS;
    const report = await build(board).report({ id: 'boss', role: 'manager' } as never, november);
    expect(report.sales.source).toBe('agency_care');
    expect(report.sales.sold).toEqual({ units: 1, value: 900_000 });
    expect(report.sellers[0].month.sales.actual).toBe(900_000);
  });

  it('a period without a sale shows the last ones, and when Mango was read', async () => {
    process.env.MANGO_USER = 'x'; process.env.MANGO_PASS = 'x';
    const syncedAt = new Date('2026-12-08T03:00:00Z');
    const report = await build({ 'mangoSale.findMany': [{ ...mangoSale({ docno: 'A', saleName: 'MR ROTHERHAM T (THOMAS)', bookDate: bangkok('2026-11-30'), netAmount: 1 }), syncedAt }] })
      .report({ id: 'boss', role: 'manager' } as never, { from: '2026-12-08', to: '2026-12-08' });
    expect(report.sales.sold.units).toBe(0);
    expect(report.sales.latest.map((r) => [r.date, r.seller])).toEqual([['2026-11-30', 'Thomas']]);
    expect(report.sales.mangoSyncedAt).toBe(syncedAt.toISOString());
  });

  /** "It has a bug and the data is not connected to our reports": made visits read 0 until the last step was saved. */
  it('visits and calls count when they are made, with the missing reports marked, for everybody who went', async () => {
    const harry = { ...seller, id: 'e-harry', name: 'Harry', userId: 'u-harry', teamId: 't1', team: { name: 'Team A' } };
    const thomas = { ...seller, teamId: 't1', team: { name: 'Team A' } };
    const plan = (id: string, over = {}) => ({
      id, employeeId: 'e-thomas', employee: { name: 'Thomas' }, planDate: new Date('2026-11-10T00:00:00Z'), planTime: null, status: 'pending', outcome: null, workflowTemplate: 'routine_visit',
      actionType: null, communicationType: null, plannedCommunicationType: null, agencyId: 'a1', agency: { id: 'a1', code: 'A1', name: 'Siam Homes' }, attendees: [], report: null, checkin: null, ...over,
    });
    const svc = build({
      'employee.findMany': [harry, thomas], 'team.findMany': [{ id: 't1', name: 'Team A' }],
      'teamTarget.findMany': [{ teamKey: 't1', period: '2026-11', visitTarget: 10, callTarget: null, salesTarget: null }],
      'kpiTarget.findMany': [{ employeeId: 'e-thomas', visitTarget: 4, callTarget: 2, salesTarget: null }],
      'visitPlan.findMany': [
        plan('reported', { report: { id: 'r', summary: 'Met the owner' }, attendees: [{ employeeId: 'e-harry' }] }),
        plan('checked-in', { checkin: { id: 'c', photos: [], _count: { photos: 0 } } }),
        plan('not-yet'), plan('off', { status: 'cancelled', checkin: { id: 'c', photos: [], _count: { photos: 0 } } }),
        plan('call', { workflowTemplate: 'call_appointment', communicationType: 'call' }),
      ],
    });
    const report = await svc.report({ id: 'boss', role: 'manager' } as never, november);
    expect(report.agencyVisits).toMatchObject({ done: 2, reported: 1, missing: 1, planned: 3, agencies: 1 });
    expect(report.agencyVisits.rows.map((r) => [r.id, r.reportState, r.seller]).sort()).toEqual([['checked-in', 'missing', 'Thomas'], ['reported', 'written', 'Thomas, Harry']]);
    expect(report.agencyVisits.bySeller).toEqual([
      { employeeId: 'e-thomas', seller: 'Thomas', count: 2, missing: 1, agencies: 1 }, { employeeId: 'e-harry', seller: 'Harry', count: 1, missing: 0, agencies: 1 },
    ]);
    expect(report.calls).toMatchObject({ done: 1, reported: 0, missing: 1 });
    // the team: the visit two of them made together is one visit; its own target, and the sellers' where it has none
    expect(report.targets.teams).toHaveLength(1);
    const month = (f: { actual: number; target: number | null; targetFrom: string | null }) => [f.actual, f.target, f.targetFrom];
    const t = report.targets.teams[0];
    expect([t.name, t.sellers, month(t.calls)]).toEqual(['Team A', 2, [1, 2, 'sellers']]);
    expect(t.visits.target).toBe(10);
    expect(report.targets.visits).toMatchObject({ target: 4, targetFrom: 'sellers', actual: t.visits.actual });
  });

  it('a total is counted by the database, not by the length of the list under it', async () => {
    const report = await build({
      'callHistory.groupBy': [
        { employeeId: 'e-thomas', direction: 'outbound', status: 'completed', _count: { _all: 1900 } },
        { employeeId: null, direction: 'outbound', status: 'rejected', _count: { _all: 111 } },
        { employeeId: null, direction: 'inbound', status: 'missed', _count: { _all: 994 } },
      ],
      'callHistory.findMany': [{ id: 'c1', startedAt: new Date(), createdAt: new Date(), employeeId: null, direction: 'inbound', status: 'missed' }],
      'customerLead.groupBy': [{ onlineChannel: 'facebook', _count: { _all: 1200 } }, { onlineChannel: null, _count: { _all: 34 } }],
      'customerRecord.groupBy': [{ customerLeadId: 'l1', _count: { _all: 600 } }, { customerLeadId: 'l2', _count: { _all: 5 } }],
    }).report({ id: 'boss', role: 'manager' } as never, november);
    expect(report.calls.log).toMatchObject({ total: 3005, outbound: 2011, missed: 1105 });
    expect(report.calls.log.rows).toHaveLength(1);
    expect(report.sellers[0].callLog).toBe(1900);
    expect(report.onlineLeads.total).toBe(1234);
    expect(report.onlineLeads.byChannel).toEqual([{ key: 'facebook', count: 1200 }, { key: 'unspecified', count: 34 }]);
    expect(report.photos.customerReports).toMatchObject({ total: 605, customers: 2 });
  });

  it('missed means what the Calls page means by it', () => {
    const web = WEB('utils', 'callStats.ts').match(/MISSED_STATUSES = \[([^\]]+)\]/)![1];
    expect(web.split(',').map((x) => x.trim().replace(/'/g, ''))).toEqual([...MISSED_CALL_STATUSES]);
  });
});

describe('a target typed into the form', () => {
  it('the five topics the owner named are saved beside the two KPI already had (2026-12-27)', () => {
    expect([...TARGET_KEYS]).toEqual(['salesTarget', 'visitTarget', 'callTarget', 'visitedUsTarget', 'customerTarget', 'newAgencyTarget', 'followupTarget']);
  });

  it('a number is kept; sales keeps satang, counts are whole', () => {
    expect(cleanTarget('salesTarget', '1500000.456')).toBe(1500000.46);
    expect(cleanTarget('visitTarget', 20.6)).toBe(21);
    expect(cleanTarget('callTarget', '0')).toBe(0);
  });

  it('empty clears it, missing leaves it, nonsense is refused instead of saved as NaN', () => {
    expect(cleanTarget('callTarget', '')).toBeNull();
    expect(cleanTarget('callTarget', null)).toBeNull();
    expect(cleanTarget('callTarget', undefined)).toBeUndefined();
    expect(cleanTarget('callTarget', 'twenty')).toBeUndefined();
    expect(cleanTarget('callTarget', -3)).toBeUndefined();
  });

  it('every day of a range, oldest first, so a day with no spend reads as zero', () => {
    expect(eachDay('2026-11-29', '2026-12-02')).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
    expect(eachDay('2026-12-02', '2026-12-01')).toEqual([]);
  });
});

describe('the call target is stored', () => {
  it('a nullable column, added at start-up, so existing rows simply have none yet', () => {
    expect(API('prisma', 'prisma.service.ts')).toContain('ALTER TABLE "kpi_targets" ADD COLUMN IF NOT EXISTS "call_target" INTEGER');
    expect(SCHEMA).toMatch(/callTarget\s+Int\?\s+@map\("call_target"\)/);
  });

  it('the KPI target route saves it, through the same cleaning rule', () => {
    const kpi = API('kpi', 'kpi.service.ts');
    expect(kpi).toContain('for (const k of TARGET_KEYS)');
    expect(kpi).toContain('cleanTarget(k, dto?.[k])');
    expect(kpi).not.toMatch(/data\[k\] = dto\[k\] === null \? null : Number\(dto\[k\]\)/);
  });
});

describe("a team's targets", () => {
  const setup = () => {
    const upsert = jest.fn(async (q: any) => q);
    const prisma = { teamTarget: { upsert }, team: { findUnique: async ({ where }: any) => (where.id === 't1' ? { id: 't1' } : null) } };
    return { upsert, svc: new ManagerReportService(prisma as never, {} as never, {} as never, {} as never) };
  };
  const boss = { id: 'boss' } as never;

  it('is saved for the team or for everybody, and a field left out keeps its value', async () => {
    const { svc, upsert } = setup();
    await svc.setTeamTarget(boss, 'all', '2026-12', { visitTarget: '120', salesTarget: '' });
    expect(upsert.mock.calls[0][0]).toMatchObject({
      where: { teamKey_period: { teamKey: 'all', period: '2026-12' } }, update: { visitTarget: 120, salesTarget: null, updatedById: 'boss' },
    });
    expect(upsert.mock.calls[0][0].update).not.toHaveProperty('callTarget');
    await svc.setTeamTarget(boss, 't1', '2026-12', { callTarget: 300 });
    expect(upsert).toHaveBeenCalledTimes(2);
  });

  it('NEGATIVE - a team or a month that is not one is refused', async () => {
    const { svc, upsert } = setup();
    await expect(svc.setTeamTarget(boss, 'nobody', '2026-12', { callTarget: 1 })).rejects.toThrow(/not in the staff list/);
    await expect(svc.setTeamTarget(boss, 'all', '2026-13', { callTarget: 1 })).rejects.toThrow(/yyyy-mm/);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('lives in a table of its own, added at start-up', () => {
    expect(API('prisma', 'prisma.service.ts')).toContain('CREATE TABLE IF NOT EXISTS "team_targets"');
    expect(SCHEMA).toMatch(/model TeamTarget \{[\s\S]*?@@unique\(\[teamKey, period\]\)\s+@@map\("team_targets"\)/);
  });
});

describe('the Manager Report route', () => {
  const ctrl = API('manager-report', 'manager-report.controller.ts');

  it('is internal only, fenced at the class, for the roles that manage', () => {
    expect(ctrl).toMatch(/@UseGuards\(InternalOnlyGuard\)\s*\n@InternalSection\('Manager Report'\)\s*\n@Roles\('admin', 'super_admin', 'manager', 'closer'\)\s*\nexport class/);
  });

  it('is registered, and reads the CRM 360 and Management services rather than copying them', () => {
    expect(API('app.module.ts')).toMatch(/ManagerReportModule/);
    expect(API('crm360', 'crm360.module.ts')).toMatch(/exports: \[Crm360Service\]/);
    expect(API('management', 'management.module.ts')).toMatch(/exports: \[ManagementService\]/);
  });

  it('counts by the rules the other pages already use', () => {
    const svc = API('manager-report', 'manager-report.service.ts');
    expect(svc).toContain('this.crm360.daily(');
    expect(svc).toContain("from '../dashboard/seller-activity-split'");
    expect(svc).toContain('overdueTaskWhere(today)');
    // the targets are measured as the KPI page measures them, from the one work ledger (2026-12-08)
    expect(svc).toContain('this.ledger.load(month)');
    expect(API('kpi', 'kpi.service.ts')).toContain('this.ledger.load(');
    // orientations from the drill tags, not from the top-ten purpose list
    expect(svc).toContain("tagged('purpose:Project Orientation')");
    expect(svc).toContain('const asOf = targetAsOf(to, today)');
    // the phone log by start time on Bangkok days, as the Calls page counts it
    expect(svc).toContain('callWhere = { startedAt: instants');
    expect(svc).not.toMatch(/callHistory\.findMany\(\{\s*where: \{ createdAt/);
  });

  it('photo reports include the ones added to customers, not only visit check-in photos', () => {
    const svc = API('manager-report', 'manager-report.service.ts');
    expect(svc).toContain("kind: 'photo', createdAt: instants");
    expect(svc).toContain('bangkokToday(r.createdAt)');
  });
});

describe('the page', () => {
  const page = WEB('pages', 'ManagerReportPage.tsx');
  const hub = WEB('pages', 'ReportsHub.tsx');
  const dialog = WEB('components', 'SellerTargetsDialog.tsx');

  it('is the first Reports tab for the roles its route allows, and nobody else sees a refusal', () => {
    expect(hub).toMatch(/\['super_admin', 'admin', 'manager', 'closer'\]\.includes\(user\.role\)/);
    expect(hub).toMatch(/tabs\.unshift\(\{ key: 'manager', label: 'Manager Report'/);
  });

  it('every figure opens its records', () => {
    expect(page).toContain("api.get<Report>('/manager-report'");
    expect(page).toContain('<PicVisitModal'); // office visits: the visits CRM 360 tagged while counting
    expect(page).toContain('nav(`/visits/${r.id}`)'); // agency visits and calls: the plan, to edit and discuss
    expect(page).toContain('nav(`/deals?open=${r.bookingId}`)');
    expect(page).toContain('nav(`/customers/${l.id}`)');
    expect(page).toContain('nav(`/management/meetings/${m.id}`)');
    expect(page).toContain('/management/tasks?filter=overdue');
    // a customer photo report opens on the customer's Photo report tab; private pictures load by id
    expect(page).toContain("nav(`/customers/${c.leadId}?tab=${encodeURIComponent('Photo report')}`)");
    expect(page).toContain('<AuthPhoto recordId={id} />');
  });

  it('keeps the range and the person in the URL, so Back from a record returns to the same report', () => {
    expect(page).toContain("sp.get('mrFrom')");
    expect(page).toContain("sp.get('mrPerson')");
  });

  it('every number of the work opens the records it counted, read from the same route', () => {
    expect(page).toContain('<WorkListDialog open={workList} path="/manager-report/work"');
    expect(page).not.toContain('month-plans'); // the route is gone
  });

  it('a Booking that could not be read is said, and its rooms are not shown as zero', () => {
    const rooms = WEB('components', 'manager/RoomSales.tsx');
    expect(rooms).toContain('LISTS.filter((l) => booking || !l.booking)');
    expect(rooms).toContain("'Booking could not be read'");
  });

  it('the targets dialog saves each changed team and seller on its own and says which did not save', () => {
    expect(dialog).toContain("'/manager-report/targets'");
    expect(dialog).toContain('save: `/kpi/target/${s.employeeId}`');
    expect(dialog).toContain('save: `/manager-report/team-targets/${t.teamKey}`');
    expect(dialog).toContain('api.post(s.save, body, { params: { period } })');
    // one box per target topic, from the report's own list (2026-12-27: five topics)
    expect(dialog).toContain('TARGETS.map((x) => ({');
    expect(dialog).toContain('key: x.field');
    expect(dialog).toContain('Promise.allSettled');
  });
});
