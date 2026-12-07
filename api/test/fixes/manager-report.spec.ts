import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  MISSED_CALL_STATUSES, TARGET_KEYS, achievement, cleanTarget, daysInMonth, dealMoveOf, eachDay, latestMovePerDeal, mangoSellerUsers,
  monthElapsedShare, monthEndOf, monthOf, monthStartOf, moveStands, splitSales, targetAsOf, targetPace,
} from '../../src/manager-report/manager-report.rules';
import { ManagerReportService } from '../../src/manager-report/manager-report.service';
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

  it('a sale by nobody in the seller table is returned as the rest, so the two add up', () => {
    const { by, other } = splitSales([
      { userId: 'u-thomas', seller: 'Thomas', units: 1, value: 3_400_000.1 },
      { userId: 'u-thomas', seller: 'Thomas', units: 1, value: 1_000_000.2 },
      { userId: 'u-boss', seller: 'Lennie', units: 1, value: 2_000_000 },
      { userId: null, seller: 'WALK IN', units: 1, value: 500_000 },
    ], new Map([['u-thomas', 'e-thomas']]));
    expect(by.get('e-thomas')).toEqual({ units: 2, value: 4_400_000.3 });
    expect(other).toEqual({ units: 2, value: 2_500_000, names: ['Lennie', 'WALK IN'] });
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
  const build = (answers: Record<string, unknown>) => {
    const index = buildCandidateIndex([{ id: 'u-thomas', name: 'Thomas' }]);
    const links = { resolver: async () => ({ index, links: new Map() }), resolve: (n: string, r: { index: typeof index }) => resolveSeller(n, r.index) };
    return new ManagerReportService(
      db({ 'employee.findMany': [seller], 'dealStage.findMany': [{ key: 'completed', isWon: true, isLost: false }, { key: 'cancelled', isWon: false, isLost: true }], ...answers }) as never,
      { daily: async () => null } as never, { team: async () => [] } as never, links as never,
    );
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
    }).report({ id: 'boss' } as never, november);

    expect(report.incomplete).toBe(false);
    expect(report.sales.source).toBe('mango');
    expect(report.sales.sold).toEqual({ units: 2, value: 4_400_000 });
    expect(report.sales.cancelled).toEqual({ units: 1, value: 2_000_000 });
    expect(report.sales.rows.map((r) => `${r.date} ${r.state} ${r.seller}`)).toEqual([
      '2026-11-30 sold MS SOMEBODY ELSE', '2026-11-20 cancelled Thomas', '2026-11-01 sold Thomas',
    ]);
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
    }).report({ id: 'boss' } as never, { ...november, employeeId: 'e-thomas' });
    expect(report.sales.sold).toEqual({ units: 1, value: 3_400_000 });
    expect(report.targets.sales.actual).toBe(3_400_000);
    expect(report.targets.salesOther).toBeNull();
  });

  it('without Mango, the deals closed on the board and still closed are the sales', async () => {
    delete process.env.MANGO_USER; delete process.env.MANGO_PASS;
    const report = await build(board).report({ id: 'boss' } as never, november);
    expect(report.sales.source).toBe('agency_care');
    expect(report.sales.sold).toEqual({ units: 1, value: 900_000 });
    expect(report.sellers[0].month.sales.actual).toBe(900_000);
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
    }).report({ id: 'boss' } as never, november);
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
  it('the three the owner named are saved beside the two KPI already had', () => {
    expect([...TARGET_KEYS]).toEqual(['salesTarget', 'visitTarget', 'callTarget', 'newAgencyTarget', 'followupTarget']);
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
    // the visit target is measured as the KPI page measures it - both read the one saved target
    expect(svc).toContain('isPhysicalVisitDone(p)');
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

  it('the targets dialog saves each changed seller on its own and says which did not save', () => {
    expect(dialog).toContain("'/manager-report/targets'");
    expect(dialog).toContain('api.post(`/kpi/target/${s.employeeId}`');
    expect(dialog).toContain("key: 'callTarget'");
    expect(dialog).toContain('Promise.allSettled');
  });
});
