import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  holdSegments, onHoldDuring, reportsWithoutLoggedCall, visitDayOf, visitsNoPlanHolds,
} from '../../src/manager-report/manager-report.rules';
import { ManagerReportService } from '../../src/manager-report/manager-report.service';
import { RoomSalesService } from '../../src/work-ledger/room-sales.service';
import { WorkLedgerService } from '../../src/work-ledger/work-ledger.service';
import { buildCandidateIndex, resolveSeller } from '../../src/deals/seller-link.rules';

/**
 * Backlog #4, owner 2026-12-15: the four tiles at the top of the Manager Report.
 *   Visits  - by the day the visit really happened (the check-in), not the plan's day.
 *   Calls   - every call: the phone log and the C ticks on the Agency Matrix; texts apart.
 *   Sold    - from Mango by book date (unchanged).
 *   On hold - the deals on hold ON THAT DAY, not the board as it stands today.
 * Each tile opens exactly what it counts.
 */
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const at = (iso: string) => new Date(iso);

describe('Visits: the day the visit really happened', () => {
  it('is the Bangkok day of the check-in, or the planned day for a visit made without one', () => {
    expect(visitDayOf({ planDate: at('2026-11-09T00:00:00Z'), checkin: { checkinAt: at('2026-11-10T03:00:00Z') } })).toBe('2026-11-10');
    // 01:00 in Bangkok on the 10th is still the 9th in UTC
    expect(visitDayOf({ planDate: at('2026-11-10T00:00:00Z'), checkin: { checkinAt: at('2026-11-09T18:00:00Z') } })).toBe('2026-11-10');
    expect(visitDayOf({ planDate: at('2026-11-10T00:00:00Z'), checkin: null })).toBe('2026-11-10');
    expect(visitDayOf({ planDate: at('2026-11-10T00:00:00Z'), checkin: { checkinAt: null } })).toBe('2026-11-10');
  });

  it('a V or an appointment is not counted again beside a plan visit of that agency, day and person', () => {
    const others = [
      { id: 'same', agencyId: 'a1', date: '2026-11-10', people: ['e1'] },
      { id: 'other-day', agencyId: 'a1', date: '2026-11-11', people: ['e1'] },
      { id: 'other-person', agencyId: 'a1', date: '2026-11-10', people: ['e2'] },
      { id: 'no-agency', agencyId: null, date: '2026-11-10', people: ['e1'] },
    ];
    expect(visitsNoPlanHolds(others, [{ agencyId: 'a1', day: '2026-11-10', people: ['e1', 'e3'] }]).map((o) => o.id))
      .toEqual(['other-day', 'other-person', 'no-agency']);
  });
});

describe('Calls: every call once', () => {
  const log = (employeeId: string | null, agencyId: string | null, day: string, direction: string | null = 'outbound') => ({ employeeId, agencyId, day, direction });
  const report = (id: string, owner: string | null, agencyId: string | null, day = '2026-11-10') => ({ id, owner, agencyId, day });

  it('a reported call the phone log holds (same seller, agency, day, outgoing) is that call, once', () => {
    const r = reportsWithoutLoggedCall(
      [report('p1', 'e1', 'a1'), report('p2', 'e1', 'a1'), report('p3', 'e1', 'a2'), report('p4', null, 'a1'), report('p5', 'e1', null)],
      [log('e1', 'a1', '2026-11-10'), log('e1', 'a2', '2026-11-11'), log('e1', 'a2', '2026-11-10', 'inbound'), log(null, 'a1', '2026-11-10')],
    );
    // one logged call to a1 is used up by p1; p2 is a second call; a2's logged call was another day or incoming
    expect(r.unmatched.map((x) => x.id)).toEqual(['p2', 'p3', 'p4', 'p5']);
    expect(r.matched).toBe(1);
  });

  it('two logged calls and one report are two calls; a call with no direction is an outgoing one', () => {
    const r = reportsWithoutLoggedCall([report('p1', 'e1', 'a1')], [log('e1', 'a1', '2026-11-10', null), log('e1', 'a1', '2026-11-10')]);
    expect(r).toEqual({ unmatched: [], matched: 1 });
  });
});

describe('On hold: the deals on hold on that day, from the stored history', () => {
  const day = (d: string) => ({ from: at(`${d}T00:00:00+07:00`), to: new Date(at(`${d}T00:00:00+07:00`).getTime() + 86_400_000) });
  const onDay = (deal: Parameters<typeof holdSegments>[0], history: Parameters<typeof holdSegments>[1], d: string) =>
    onHoldDuring(holdSegments(deal, history), day(d).from, day(d).to);
  const change = (when: string, oldStage: string | null, oldSubStatus: string | null, newStage: string, newSubStatus: string | null = null) =>
    ({ changedAt: at(when), oldStage, oldSubStatus, newStage, newSubStatus });

  const sold = {
    deal: { status: 'completed', createdAt: at('2026-11-01T03:00:00Z'), stageChangedAt: at('2026-11-10T05:00:00Z') },
    history: [
      change('2026-11-02T03:00:00Z', 'open', null, 'holding_reservation', 'holding'),
      change('2026-11-10T05:00:00Z', 'holding_reservation', 'holding', 'completed'),
    ],
  };

  it('a deal held from the 2nd and sold on the 10th was on hold from the 2nd to the 10th, and not after', () => {
    expect(onDay(sold.deal, sold.history, '2026-11-01')).toBeNull();
    expect(onDay(sold.deal, sold.history, '2026-11-05')).toEqual({ since: at('2026-11-02T03:00:00Z'), until: at('2026-11-10T05:00:00Z'), side: 'holding', how: 'history' });
    expect(onDay(sold.deal, sold.history, '2026-11-10')).not.toBeNull(); // held that morning
    expect(onDay(sold.deal, sold.history, '2026-11-11')).toBeNull();
  });

  it('a deal created on hold was on hold from its creation: the first change says where it stood', () => {
    const deal = { status: 'open', createdAt: at('2026-11-01T03:00:00Z'), stageChangedAt: at('2026-11-08T03:00:00Z') };
    const history = [change('2026-11-08T03:00:00Z', 'holding_reservation', null, 'open')];
    expect(onDay(deal, history, '2026-11-03')).toMatchObject({ since: at('2026-11-01T03:00:00Z'), side: 'unsorted', how: 'history' });
    expect(onDay(deal, history, '2026-11-09')).toBeNull();
  });

  it('a reservation is not on hold; the old stage keys still are', () => {
    const reserved = { status: 'holding_reservation', subStatus: 'reservation', createdAt: at('2026-11-01T03:00:00Z') };
    expect(onDay(reserved, [change('2026-11-01T04:00:00Z', 'open', null, 'holding_reservation', 'reservation')], '2026-11-05')).toBeNull();
    const legacy = { status: 'holding', createdAt: at('2026-11-01T03:00:00Z') };
    expect(onDay(legacy, [change('2026-11-01T04:00:00Z', 'open', null, 'holding')], '2026-11-05')).toMatchObject({ side: 'holding' });
  });

  it('with no history, the deal stands where it is since its stage date, and before that is not known', () => {
    const deal = { status: 'holding_reservation', subStatus: null, createdAt: at('2026-11-01T03:00:00Z'), stageChangedAt: at('2026-11-12T03:00:00Z') };
    expect(onDay(deal, [], '2026-11-10')).toBeNull();
    expect(onDay(deal, [], '2026-11-12')).toMatchObject({ since: at('2026-11-12T03:00:00Z'), until: null, how: 'stage date', side: 'unsorted' });
    const never = { status: 'holding_reservation', subStatus: 'holding', createdAt: at('2026-11-05T03:00:00Z'), stageChangedAt: null };
    expect(onDay(never, [], '2026-11-04')).toBeNull();
    expect(onDay(never, [], '2026-11-06')).toMatchObject({ since: at('2026-11-05T03:00:00Z'), how: 'stage date' });
  });

  it('a move the history did not record (a restore, an import) ends the hold at the stage date', () => {
    const deal = { status: 'open', createdAt: at('2026-11-01T03:00:00Z'), stageChangedAt: at('2026-11-09T03:00:00Z') };
    const history = [change('2026-11-02T03:00:00Z', 'open', null, 'holding_reservation', 'holding')];
    expect(holdSegments(deal, history).map((s) => [s.side, s.how])).toEqual([[null, 'history'], ['holding', 'history'], [null, 'stage date']]);
    expect(onDay(deal, history, '2026-11-08')).toMatchObject({ until: at('2026-11-09T03:00:00Z') });
    expect(onDay(deal, history, '2026-11-10')).toBeNull();
  });
});

describe('the four tiles, from the service', () => {
  /** A database that answers each read with what a test gives, or nothing; an answer may read the query. */
  type Answer = unknown | ((args: { where?: Record<string, unknown> }) => unknown);
  const db = (answers: Record<string, Answer>) => new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, op: string) => async (args: { where?: Record<string, unknown> } = {}) => {
        const a = answers[`${model}.${op}`];
        if (typeof a === 'function') return (a as (x: typeof args) => unknown)(args);
        return a ?? (op === 'findFirst' || op === 'findUnique' ? null : op === 'count' ? 0 : []);
      },
    }),
  });
  const thomas = { id: 'e-thomas', name: 'Thomas', code: 'S1', position: 'sales', userId: 'u-thomas', photoUrl: null, user: null, teamId: null, team: null };
  const build = (answers: Record<string, Answer>) => {
    const index = buildCandidateIndex([{ id: 'u-thomas', name: 'Thomas' }]);
    const links = { resolver: async () => ({ index, links: new Map() }), resolve: (n: string, r: { index: typeof index }) => resolveSeller(n, r.index) };
    const prisma = db({
      'employee.findMany': [thomas], 'user.findMany': [{ id: 'u-thomas', name: 'Thomas' }, { id: 'u-other', name: 'Nok' }],
      'dealStage.findMany': [{ key: 'completed', isWon: true, isLost: false }, { key: 'cancelled', isWon: false, isLost: true }], ...answers,
    }) as never;
    const booking = { rooms: async () => ({ connected: false, error: null, readAt: null, rows: [] }), moves: async () => ({ connected: false, error: null, readAt: null, rows: [] }) };
    const rooms = new RoomSalesService(prisma, links as never, booking as never, { matchAgencies: async () => new Map() } as never);
    const ledger = new WorkLedgerService(prisma, rooms, {} as never);
    return new ManagerReportService(prisma, { daily: async () => null } as never, { team: async () => [] } as never, ledger);
  };
  const manager = { id: 'boss', role: 'manager' } as never;
  const nov10 = { from: '2026-11-10', to: '2026-11-10' };

  const plan = (id: string, planDay: string, over: Record<string, unknown> = {}) => ({
    id, employeeId: 'e-thomas', employee: { name: 'Thomas' }, planDate: at(`${planDay}T00:00:00Z`), planTime: '10:00', status: 'pending', outcome: null,
    workflowTemplate: 'routine_visit', actionType: null, communicationType: null, plannedCommunicationType: null, agencyId: 'a1',
    agency: { id: 'a1', code: 'A1', name: 'Siam Homes' }, attendees: [], report: null, checkin: null, ...over,
  });
  const checkedIn = (iso: string) => ({ checkin: { id: `c-${iso}`, checkinAt: at(iso), photos: [], _count: { photos: 0 } } });
  const agency = (id: string) => ({ agencyId: id, agency: { id, code: id.toUpperCase(), name: `Agency ${id}` } });
  const mark = (id: string, agencyId: string, activityType: string) => ({
    id, agencyId, employeeId: 'e-thomas', date: at('2026-11-10T00:00:00Z'), activityType, status: 'done', note: null, reason: null, purpose: null, customerName: null,
  });

  it('Visits count on the day of the check-in: a plan of the 9th made on the 10th is the 10th\'s, a plan of the 10th made on the 11th is not', async () => {
    const late = plan('v-late', '2026-11-09', checkedIn('2026-11-10T03:00:00Z'));
    const report = await build({
      'visitPlan.findMany': (args) => (args.where?.checkin ? [late] : [
        plan('v-moved', '2026-11-10', { ...checkedIn('2026-11-11T02:00:00Z'), ...agency('a5') }),
        plan('v-ontime', '2026-11-10', { ...checkedIn('2026-11-10T04:00:00Z'), ...agency('a6') }),
      ]),
      // a V ticked for the late visit on the day it happened: the same visit
      'agencyActivityMark.findMany': [mark('m-v', 'a1', 'visit')],
    }).report(manager, nov10);

    expect(report.agencyVisits.done).toBe(2);
    expect(report.headline.agencyVisits).toBe(2);
    expect(report.agencyVisits.rows.map((r) => [r.id, r.date, (r as { plannedFor?: string }).plannedFor, r.time])).toEqual([
      ['v-ontime', '2026-11-10', '2026-11-10', '10:00'], ['v-late', '2026-11-10', '2026-11-09', null],
    ]);
    // the tile opens exactly the rows it counts
    expect(report.agencyVisits.rows).toHaveLength(report.headline.agencyVisits);
  });

  it('Calls are the phone log and the reported calls it does not hold; texts are not calls', async () => {
    const call = (id: string, agencyId: string) => plan(id, '2026-11-10', { workflowTemplate: 'call_appointment', communicationType: 'call', ...agency(agencyId) });
    const logged = [
      { id: 'c1', createdAt: at('2026-11-10T03:00:00Z'), startedAt: at('2026-11-10T03:00:00Z'), employeeId: 'e-thomas', agencyId: 'a1', direction: 'outbound', status: 'completed', durationSec: 60,
        contactName: 'Siam Homes', toNumber: null, fromNumber: null, leadId: null, campaignId: null, summary: null, followUp: null, deviceName: null },
      { id: 'c2', createdAt: at('2026-11-10T04:00:00Z'), startedAt: at('2026-11-10T04:00:00Z'), employeeId: null, agencyId: null, direction: 'inbound', status: 'missed', durationSec: 0,
        contactName: 'A customer', toNumber: null, fromNumber: null, leadId: null, campaignId: null, summary: null, followUp: null, deviceName: null },
    ];
    const report = await build({
      'visitPlan.findMany': (args) => (args.where?.checkin ? [] : [call('call-a1', 'a1'), call('call-a3', 'a3')]),
      'callHistory.findMany': (args) => (args.where?.agencyId ? logged.filter((c) => c.agencyId && c.status === 'completed') : logged),
      'callHistory.groupBy': [
        { employeeId: 'e-thomas', direction: 'outbound', status: 'completed', _count: { _all: 1 } },
        { employeeId: null, direction: 'inbound', status: 'missed', _count: { _all: 1 } },
      ],
      'agencyActivityMark.findMany': [
        mark('m-a2', 'a2', 'call'), // a C with no plan behind it: a call
        mark('m-a1', 'a1', 'call'), // the C of the call plan to a1: that call
        mark('m-a4', 'a4', 'line'), // a text
      ],
      'agency.findMany': [{ id: 'a2', code: 'A2', name: 'Agency a2' }],
    }).report(manager, nov10);

    // c1 is the reported call to a1; the call to a3 and the C to a2 are in no log
    expect(report.calls.every).toMatchObject({ total: 4, logged: 2, reported: 2, matched: 1, ticks: 1 });
    expect(report.headline.calls).toBe(4);
    expect(report.calls.every.rows.map((r) => r.id).sort()).toEqual(['call-a3', 'matrix:m-a2']);
    expect(report.calls.every.rows.find((r) => r.id === 'matrix:m-a2')).toMatchObject({ type: 'Agency Matrix · C (a call or a LINE message)', agency: 'A2 Agency a2', link: '/agencies/a2' });
    // the tile's list is these rows and the whole phone log, so it adds up to the tile
    expect(report.calls.every.logged + report.calls.every.rows.length).toBe(report.headline.calls);
    expect(report.calls.done).toBe(2); // the section's calls made stay the plans
  });

  it('On hold: the deals on hold that day, whoever looks; one person\'s report holds their deals only', async () => {
    const deal = (id: string, status: string, over: Record<string, unknown> = {}) => ({
      id, status, subStatus: null, customerName: id, projectName: 'Love It', interestedProjects: [], unit: 'D-818', unitCount: 1, sellingPrice: 3_000_000, discount: 0,
      dealType: 'sale', rentMonthly: null, rentMonths: null, saleId: 'u-thomas', closerId: null, leadId: null, agencyId: null, agentName: null,
      createdAt: at('2026-11-01T03:00:00Z'), stageChangedAt: null, expireDate: null, ...over,
    });
    const candidates = [
      deal('held', 'holding_reservation', { subStatus: 'holding', expireDate: at('2026-11-20T00:00:00Z') }),
      deal('sold-that-day', 'completed', { stageChangedAt: at('2026-11-10T05:00:00Z') }),
      deal('released-before', 'open', { stageChangedAt: at('2026-11-08T03:00:00Z') }),
      deal('reserved', 'holding_reservation', { subStatus: 'reservation' }),
      deal('held-later', 'holding_reservation', { stageChangedAt: at('2026-11-12T03:00:00Z') }),
      deal('no-history', 'holding_reservation', { subStatus: 'holding', createdAt: at('2026-11-05T03:00:00Z') }),
      deal('nok', 'holding_reservation', { subStatus: 'holding', saleId: 'u-other' }),
    ];
    const ch = (bookingId: string, when: string, oldStage: string, oldSubStatus: string | null, newStage: string, newSubStatus: string | null = null) =>
      ({ bookingId, changedAt: at(when), oldStage, oldSubStatus, newStage, newSubStatus });
    const history = [
      ch('held', '2026-11-01T04:00:00Z', 'open', null, 'holding_reservation', 'holding'),
      ch('sold-that-day', '2026-11-02T03:00:00Z', 'open', null, 'holding_reservation', 'holding'),
      ch('sold-that-day', '2026-11-10T05:00:00Z', 'holding_reservation', 'holding', 'completed'),
      ch('released-before', '2026-11-03T03:00:00Z', 'open', null, 'holding_reservation', 'holding'),
      ch('released-before', '2026-11-08T03:00:00Z', 'holding_reservation', 'holding', 'open'),
      ch('reserved', '2026-11-01T04:00:00Z', 'open', null, 'holding_reservation', 'reservation'),
      ch('nok', '2026-11-01T04:00:00Z', 'open', null, 'holding_reservation', 'holding'),
    ];
    const answers: Record<string, Answer> = {
      'booking.findMany': (args) => (args.where?.OR ? candidates : []),
      'leadStatusHistory.findMany': (args) => (args.where?.bookingId ? history : args.where?.oldStage ? history.filter((h) => h.changedAt >= at('2026-11-09T17:00:00Z')) : []),
    };
    const report = await build(answers).report(manager, nov10);
    const onHold = report.deals.onHold;
    expect(onHold.rows.map((r) => r.bookingId).sort()).toEqual(['held', 'no-history', 'nok', 'sold-that-day']);
    expect(report.headline.onHold).toBe(4);
    expect(onHold).toMatchObject({ deals: 4, units: 4, value: 12_000_000 });
    expect(onHold.rows.find((r) => r.bookingId === 'sold-that-day')).toMatchObject({ until: '2026-11-10T05:00:00.000Z', how: 'history', side: 'holding' });
    expect(onHold.rows.find((r) => r.bookingId === 'no-history')).toMatchObject({ since: '2026-11-05T03:00:00.000Z', until: null, how: 'stage date' });
    expect(onHold.rows.find((r) => r.bookingId === 'held')).toMatchObject({ expires: '2026-11-20', seller: 'Thomas' });

    const mine = await build(answers).report(manager, { ...nov10, employeeId: 'e-thomas' });
    expect(mine.deals.onHold.rows.map((r) => r.bookingId).sort()).toEqual(['held', 'no-history', 'sold-that-day']);
  });

  it('the page: four tiles that open what they count, sold unchanged', () => {
    const page = WEB('pages', 'ManagerReportPage.tsx');
    const tiles = page.slice(page.indexOf('the four tiles of the day'), page.indexOf('label="Units cancelled"'));
    expect(tiles).toContain('label="We visited agencies" value={num(h.agencyVisits)} color="#7c3aed" onClick={showVisits(\'done\')}');
    expect(tiles).toContain('label="Calls" value={num(every.total)}');
    expect(tiles).toContain('onClick={openEveryCall}');
    expect(tiles).toContain('label="Units sold" value={num(h.sold)} color="#16a34a" onClick={showRooms(\'sold\')}');
    expect(tiles).toContain('label="On hold" value={num(onHold.deals)}');
    expect(tiles).toContain('onClick={openOnHold}');
    // the Calls list: the reported calls the log does not hold, then the whole phone log
    expect(page).toContain("sellerList.kind === 'calls'");
    expect(page).toMatch(/<CallLog kind="all" total=\{sellerList\.logged\}/);
    expect(page).toContain("sellerList.kind === 'hold'");
  });
});
