import { BadRequestException } from '@nestjs/common';
import { FigureKey, FigureVisit, StatsRow, figureReport, figureRows, parseFigure, periodFigures } from './gallery-stats.rules';
import { GalleryAppointmentService } from './gallery-appointment.service';

/**
 * Every figure of the Dashboard's "Appointments — last N days" block opens the appointments it
 * counted (owner, 2026-12-29: "make this dashboard interactive: when we click it show us the data
 * information and report list of the figures we click on"). These hold each list to its number.
 */

const now = new Date('2026-09-22T07:00:00Z'); // 14:00 Bangkok
const at = (hhmm: string) => new Date(`2026-09-22T${hhmm}:00+07:00`);
let n = 0;
const row = (over: Partial<StatsRow>): StatsRow => ({
  id: `a${++n}`, status: 'pending', source: 'agency', directChannel: null,
  meetingMode: 'marina_office', saleId: 's1', startTime: at('10:00'), checkInAt: null, postponeCount: 0, leadId: null, ...over,
});

const arrivedAt = at('10:05');
const ROWS: StatsRow[] = [
  row({ status: 'checked_in', checkInAt: arrivedAt, leadId: 'L1' }), // arrived → deal after → sold
  row({ status: 'completed', checkInAt: arrivedAt, leadId: 'L3', saleId: 's2' }), // arrived → deal after, not sold
  row({ status: 'checked_in', checkInAt: arrivedAt, leadId: 'L2', source: 'direct', directChannel: 'online', meetingMode: 'online_meeting', saleId: 's2' }), // deal BEFORE → not counted
  row({ status: 'checked_in', checkInAt: arrivedAt, source: 'direct', directChannel: 'call', meetingMode: 'project_visit' }), // no lead
  row({ status: 'no_show', postponeCount: 1, source: 'direct', directChannel: 'online' }),
  row({ status: 'cancelled', saleId: 's2', postponeCount: 2 }), // postponed, then cancelled
  row({ status: 'cancelled', source: 'direct', directChannel: 'call', meetingMode: null, saleId: null }),
  row({ status: 'pending', startTime: new Date('2026-09-25T03:00:00Z'), postponeCount: 1 }), // next week — not due yet
  row({ status: 'pending', startTime: at('09:00'), meetingMode: null, saleId: null }), // late, old-form (no meeting mode)
];
const DEALS = [
  { leadId: 'L1', createdAt: at('11:00'), soldAt: new Date('2026-09-23T05:00:00Z') },
  { leadId: 'L3', createdAt: at('12:00'), soldAt: null },
  { leadId: 'L2', createdAt: new Date('2026-08-01T00:00:00Z'), soldAt: null }, // existed before the visit
];

describe('the appointments behind each period figure', () => {
  const f = periodFigures(ROWS, DEALS, now);
  const count = (k: FigureKey) => figureRows(ROWS, DEALS, k, now).length;

  it('every list holds exactly the number on its figure', () => {
    expect(count('booked')).toBe(f.booked);
    expect(count('arrived')).toBe(f.showUp.count);
    expect(count('due')).toBe(f.showUp.of);
    expect(count('postponed')).toBe(f.postponeRate.count);
    expect(count('cancelled')).toBe(f.cancelRate.count);
    expect(count('noShow')).toBe(f.noShow);
    // the funnel
    expect(count('live')).toBe(f.funnel.booked);
    expect(count('arrived')).toBe(f.funnel.arrived);
    expect(count('deal')).toBe(f.funnel.deal);
    expect(count('sold')).toBe(f.funnel.sold);
    // the breakdowns
    for (const s of ['agency', 'online', 'call'] as const) expect(count(`source:${s}`)).toBe(f.bySource[s]);
    for (const m of Object.keys(f.byMode)) expect(count(`mode:${m}`)).toBe(f.byMode[m]);
    for (const s of f.bySale) expect(count(`sale:${s.saleId}`)).toBe(s.booked);
  });

  it('the fixture covers every figure with something in it, so the equalities above mean something', () => {
    expect(f).toMatchObject({ booked: 9, noShow: 1, showUp: { count: 4, of: 6 }, postponeRate: { count: 3 }, cancelRate: { count: 2 } });
    expect(f.funnel).toMatchObject({ booked: 7, arrived: 4, deal: 2, sold: 1 });
  });

  it('a rate opens the ones it counted, which are among those it was counted over', () => {
    const due = new Set(figureRows(ROWS, DEALS, 'due', now).map((r) => r.id));
    expect(figureRows(ROWS, DEALS, 'arrived', now).every((r) => due.has(r.id))).toBe(true);
    // a meeting next week is not due, and a cancelled one is not either
    expect(due.has(ROWS[7].id)).toBe(false);
    expect(due.has(ROWS[5].id)).toBe(false);
  });

  it('a deal opened before the arrival does not put the arrival under "deal opened"', () => {
    const deal = figureRows(ROWS, DEALS, 'deal', now).map((r) => r.id);
    expect(deal).toEqual([ROWS[0].id, ROWS[1].id]);
    expect(figureRows(ROWS, DEALS, 'sold', now).map((r) => r.id)).toEqual([ROWS[0].id]);
  });

  it('the breakdowns leave cancelled ones out, as their bars do', () => {
    expect(figureRows(ROWS, DEALS, 'source:call', now).map((r) => r.id)).toEqual([ROWS[3].id]);
    expect(figureRows(ROWS, DEALS, 'sale:s2', now).map((r) => r.id)).toEqual([ROWS[1].id, ROWS[2].id]);
  });
});

describe('which figure the address asks for', () => {
  it('takes the figures on the page', () => {
    for (const k of ['booked', 'arrived', 'due', 'postponed', 'cancelled', 'noShow', 'live', 'deal', 'sold',
      'source:agency', 'source:online', 'source:call', 'mode:marina_office', 'sale:cm1abc-def_2']) {
      expect(parseFigure(k)).toBe(k);
    }
  });
  it('refuses anything else', () => {
    for (const k of [undefined, '', 'everything', 'source:web', 'source:', 'sale:', 'mode:a b', `sale:${'x'.repeat(65)}`, ['booked'], 'booked;drop']) {
      expect(parseFigure(k)).toBeNull();
    }
  });
});

describe('GET /gallery-appointments/stats/records', () => {
  const USER = { id: 'u1', name: 'Reception', role: 'staff', activeRole: 'staff' } as never;
  const AGENCY = { id: 'u9', name: 'Agent', role: 'agency_user', activeRole: 'agency_user' } as never;
  const PERIOD_ROWS = [
    { ...row({ status: 'checked_in', checkInAt: arrivedAt, leadId: 'L1' }), id: 'p1', apptNo: 'APT-1' },
    { ...row({ status: 'cancelled' }), id: 'p2', apptNo: 'APT-2' },
    { ...row({ status: 'pending', source: 'direct', directChannel: 'online' }), id: 'p3', apptNo: 'APT-3' },
  ];

  function db(periodRows: typeof PERIOD_ROWS = PERIOD_ROWS, visits: unknown[] = []) {
    const m: any = {
      appointment: {
        // first read: the period's rows, as `stats` reads them; second: the picked ones in full
        findMany: jest.fn()
          .mockResolvedValueOnce(periodRows)
          .mockImplementation(async (q: any) => periodRows
            .filter((r) => q.where.id.in.includes(r.id))
            .map((r) => ({ ...r, endTime: null, projectIds: [], coSaleIds: [], participantIds: [], purposes: [], agency: null, sale: null, closer: null, createdBy: { id: 'u1', name: 'Reception' } }))),
        count: jest.fn().mockResolvedValue(0),
      },
      appointmentEvent: { findMany: jest.fn().mockResolvedValue([]) },
      booking: { findMany: jest.fn().mockResolvedValue([]) },
      officeVisit: { findMany: jest.fn().mockResolvedValue(visits) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      project: { findMany: jest.fn().mockResolvedValue([]) },
      customerLead: { findMany: jest.fn().mockResolvedValue([]) },
      employee: { findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn().mockResolvedValue({ id: 'e1', teamId: null, position: 'staff' }), findMany: jest.fn().mockResolvedValue([]) },
      team: { findMany: jest.fn().mockResolvedValue([]) },
      agency: { findMany: jest.fn().mockResolvedValue([]) },
    };
    return m;
  }
  const selfOnlyVisibility = {
    resolveTarget: async (u: { id: string }) => ({ userId: u.id }),
    levelFor: async () => 'self',
    teamScope: async () => null,
  } as never;
  const svc = (m: any) => new GalleryAppointmentService(m, { log: jest.fn() } as never, { emitChange: jest.fn() } as never, { emit: jest.fn() } as never, selfOnlyVisibility);

  it('reads the same set as the figures, and returns only the figure\'s appointments', async () => {
    const m = db();
    const r = await svc(m).statsRecords(USER, { figure: 'live', from: '2026-09-01', to: '2026-09-22' });
    const first = m.appointment.findMany.mock.calls[0][0];
    expect(first.where).toMatchObject({ deletedAt: null });
    expect(first.where.OR).toEqual(expect.arrayContaining([{ meetingMode: { not: null } }]));
    expect(m.appointment.findMany.mock.calls[1][0].where.id.in).toEqual(['p1', 'p3']); // the cancelled one is not "live"
    expect(r).toMatchObject({ from: '2026-09-01', to: '2026-09-22', figure: 'live', total: 2 });
    expect(r.items.map((i: any) => i.apptNo)).toEqual(['APT-1', 'APT-3']);
    expect(r.items[0]).toHaveProperty('display', 'arrived');
  });

  it('reads deals only for the figures that need them', async () => {
    const m = db();
    await svc(m).statsRecords(USER, { figure: 'source:online' });
    const dealReads = m.booking.findMany.mock.calls.filter((c: any[]) => c[0]?.where?.leadId?.in);
    expect(dealReads).toHaveLength(0);
    const m2 = db();
    await svc(m2).statsRecords(USER, { figure: 'deal' });
    expect(m2.booking.findMany.mock.calls.at(-1)[0].where).toMatchObject({ leadId: { in: ['L1'] }, dataScope: { not: 'legacy' } });
  });

  it('a figure with nothing in it reads no rows', async () => {
    const m = db();
    const r = await svc(m).statsRecords(USER, { figure: 'noShow' });
    expect(m.appointment.findMany).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ total: 0, items: [] });
  });

  it('refuses an unknown figure, and agency accounts', async () => {
    await expect(svc(db()).statsRecords(USER, { figure: 'everything' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc(db()).statsRecords(AGENCY, { figure: 'booked' })).rejects.toThrow();
  });

  // owner, 2026-12-30: "if report have how report also clear" — each arrival shows its visit report
  describe('the visit report of each appointment', () => {
    const MANAGER = { id: 'm1', name: 'Boss', role: 'manager', activeRole: 'manager' } as never;
    const visit = (over: Record<string, unknown> = {}) => ({
      id: 'v1', appointmentId: 'p1', visitNo: 'OV-1', status: 'completed', visitAt: arrivedAt,
      note: null, result: 'Will book next week', discussionTopics: ['Price', 'Payment plan'],
      nextAction: 'Send the price list', nextVisitDate: new Date('2026-09-25T00:00:00Z'), photos: [{ url: 'x' }, { url: 'y' }],
      createdById: 'u9', saleId: 'u9', saleIds: ['u9'], ...over,
    });
    const mine = PERIOD_ROWS.map((r) => ({ ...r, saleId: 'u1' })); // in u1's sight

    it('reads the visits of the listed appointments only, leaving deleted ones out', async () => {
      const m = db(PERIOD_ROWS, [visit()]);
      await svc(m).statsRecords(MANAGER, { figure: 'arrived' });
      const reads = m.officeVisit.findMany.mock.calls.map((c: any[]) => c[0].where);
      expect(reads).toContainEqual({ appointmentId: { in: ['p1'] }, deletedAt: null });
    });

    it('a manager gets what the report says', async () => {
      const r = await svc(db(PERIOD_ROWS, [visit()])).statsRecords(MANAGER, { figure: 'arrived' });
      expect(r.items[0].report).toEqual({
        visitId: 'v1', visitNo: 'OV-1', done: true, mayRead: true, topics: 'Price, Payment plan',
        result: 'Will book next week', nextPlan: 'Send the price list', nextDate: '2026-09-25', photoCount: 2,
      });
    });

    it('someone not on the visit sees that it is done, not what it says', async () => {
      const r = await svc(db(mine, [visit()])).statsRecords(USER, { figure: 'arrived' });
      expect(r.items[0].report).toMatchObject({ visitNo: 'OV-1', done: true, mayRead: false, topics: null, result: null, nextPlan: null, photoCount: 0 });
    });

    it('the salesperson on the visit reads it', async () => {
      const r = await svc(db(mine, [visit({ saleId: 'u1', saleIds: ['u1'] })])).statsRecords(USER, { figure: 'arrived' });
      expect(r.items[0].report).toMatchObject({ mayRead: true, result: 'Will book next week' });
    });

    it('a customer out of sight has no report at all, like the rest of who they are', async () => {
      const r = await svc(db(PERIOD_ROWS, [visit({ saleId: 'u1', saleIds: ['u1'] })])).statsRecords(USER, { figure: 'arrived' });
      expect(r.items[0]).toHaveProperty('identityHidden', true);
      expect(r.items[0].report).toBeNull();
    });

    it('an appointment with no visit has no report, and nothing is read for a list with none', async () => {
      const m = db(PERIOD_ROWS, []);
      const r = await svc(m).statsRecords(MANAGER, { figure: 'cancelled' });
      expect(r.items[0].report).toBeNull();
      expect(m.employee.findFirst).not.toHaveBeenCalled();
    });
  });
});

describe('figureReport', () => {
  const v = (over: Partial<FigureVisit> = {}): FigureVisit => ({
    id: 'v1', visitNo: 'OV-1', status: 'checked_in', note: '  Asked about the price  ', result: '', discussionTopics: [],
    nextAction: null, nextVisitDate: null, photos: [], ...over,
  });

  it('what was talked about is the topics picked, else the text typed, as the visit page shows it', () => {
    expect(figureReport(v(), true).topics).toBe('Asked about the price');
    expect(figureReport(v({ discussionTopics: ['Price', ' ', 'Unit selection'] }), true).topics).toBe('Price, Unit selection');
  });

  it('a report still waiting is not done, and blank text is no text', () => {
    expect(figureReport(v(), true)).toMatchObject({ done: false, result: null, nextPlan: null, nextDate: null, photoCount: 0 });
    expect(figureReport(v({ status: 'completed' }), true).done).toBe(true);
  });

  it('gives no words to someone who may not open the visit', () => {
    const r = figureReport(v({ status: 'completed', result: 'Booked', photos: [{}, {}] }), false);
    expect(r).toEqual({ visitId: 'v1', visitNo: 'OV-1', done: true, mayRead: false, topics: null, result: null, nextPlan: null, nextDate: null, photoCount: 0 });
  });
});
