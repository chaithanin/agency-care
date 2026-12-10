import { StatsRow, displayStatus, periodFigures, statsRange, todayFigures } from './gallery-stats.rules';
import { GalleryAppointmentService } from './gallery-appointment.service';

const now = new Date('2026-09-22T07:00:00Z'); // 14:00 Bangkok
const at = (hhmm: string) => new Date(`2026-09-22T${hhmm}:00+07:00`);

describe('the Dashboard status chip', () => {
  it('follows the appointment; an open one whose time has passed reads Late', () => {
    expect(displayStatus({ status: 'pending', startTime: at('15:00'), postponeCount: 0 }, now)).toBe('upcoming');
    expect(displayStatus({ status: 'confirmed', startTime: at('15:00'), postponeCount: 2 }, now)).toBe('postponed');
    expect(displayStatus({ status: 'pending', startTime: at('13:30'), postponeCount: 0 }, now)).toBe('late');
    expect(displayStatus({ status: 'pending', startTime: at('13:30'), postponeCount: 1 }, now)).toBe('late'); // late wins
    expect(displayStatus({ status: 'checked_in', startTime: at('13:30'), postponeCount: 0 }, now)).toBe('arrived');
    expect(displayStatus({ status: 'no_show', startTime: at('10:00'), postponeCount: 0 }, now)).toBe('no_show');
    expect(displayStatus({ status: 'cancelled', startTime: at('16:00'), postponeCount: 0 }, now)).toBe('cancelled');
  });
});

describe("today's figures", () => {
  it('count each appointment once; cancelled ones stay out of "booked"', () => {
    const list = [
      { status: 'checked_in', startTime: at('10:00'), postponeCount: 0 },
      { status: 'pending', startTime: at('13:00'), postponeCount: 0 }, // late
      { status: 'pending', startTime: at('16:00'), postponeCount: 0 }, // to come
      { status: 'pending', startTime: at('17:00'), postponeCount: 1 }, // postponed to today, to come
      { status: 'no_show', startTime: at('09:00'), postponeCount: 0 },
      { status: 'cancelled', startTime: at('11:00'), postponeCount: 0 },
    ];
    const f = todayFigures(list, 2, now);
    expect(f).toEqual({ booked: 5, arrived: 1, toCome: 2, late: 1, noShow: 1, cancelled: 1, movedAway: 2 });
    expect(f.arrived + f.toCome + f.late + f.noShow).toBe(f.booked);
  });
});

const row = (over: Partial<StatsRow>): StatsRow => ({
  id: Math.random().toString(36).slice(2), status: 'pending', source: 'agency', directChannel: null,
  meetingMode: 'marina_office', saleId: 's1', startTime: at('10:00'), checkInAt: null, postponeCount: 0, leadId: null, ...over,
});

describe('period figures', () => {
  const arrivedAt = at('10:05');
  const ROWS: StatsRow[] = [
    row({ status: 'checked_in', checkInAt: arrivedAt, leadId: 'L1' }), // arrived → deal after → sold
    row({ status: 'checked_in', checkInAt: arrivedAt, leadId: 'L2', source: 'direct', directChannel: 'online', meetingMode: 'online_meeting', saleId: 's2' }), // arrived, deal BEFORE → not counted
    row({ status: 'checked_in', checkInAt: arrivedAt, source: 'direct', directChannel: 'call', meetingMode: 'project_visit' }), // arrived, no lead
    row({ status: 'no_show', postponeCount: 1 }),
    row({ status: 'cancelled', saleId: 's2' }),
    row({ status: 'pending', startTime: new Date('2026-09-25T03:00:00Z') }), // next week — not due yet
  ];
  const DEALS = [
    { leadId: 'L1', createdAt: at('11:00'), soldAt: new Date('2026-09-23T05:00:00Z') },
    { leadId: 'L2', createdAt: new Date('2026-08-01T00:00:00Z'), soldAt: null }, // existed before the visit
  ];
  const f = periodFigures(ROWS, DEALS, now);

  it('show-up counts only appointments whose time has come', () => {
    expect(f.showUp).toEqual({ count: 3, of: 4, pct: 75 }); // 3 arrived of (3 arrived + 1 no-show); cancelled + future left out
  });

  it('postpone and cancel rates are out of everything booked', () => {
    expect(f.postponeRate).toEqual({ count: 1, of: 6, pct: 17 });
    expect(f.cancelRate).toEqual({ count: 1, of: 6, pct: 17 });
  });

  it('source and meeting type leave cancelled appointments out', () => {
    expect(f.bySource).toEqual({ agency: 3, online: 1, call: 1 });
    expect(f.byMode).toEqual({ marina_office: 3, online_meeting: 1, project_visit: 1 });
  });

  it('by salesperson: booked and arrived, busiest first', () => {
    expect(f.bySale).toEqual([
      { saleId: 's1', booked: 4, arrived: 2 },
      { saleId: 's2', booked: 1, arrived: 1 },
    ]);
  });

  it('appointment → arrived → deal only counts a deal opened on or after the arrival', () => {
    expect(f.funnel).toEqual({ booked: 5, arrived: 3, arrivedWithLead: 2, deal: 1, sold: 1 });
  });

  it('an empty period gives no rate rather than 0%', () => {
    expect(periodFigures([], [], now).showUp).toEqual({ count: 0, of: 0, pct: null });
  });
});

describe('the period asked for', () => {
  it('defaults to the last 30 days including today', () => {
    expect(statsRange(undefined, undefined, '2026-09-22')).toEqual({ from: '2026-08-24', to: '2026-09-22' });
  });
  it('never runs backwards and never longer than a year', () => {
    expect(statsRange('2026-10-01', '2026-09-22', '2026-09-22')).toEqual({ from: '2026-09-22', to: '2026-09-22' });
    expect(statsRange('2020-01-01', '2026-09-22', '2026-09-22').from).toBe('2025-09-22');
    expect(statsRange('nonsense', 'x', '2026-09-22')).toEqual({ from: '2026-08-24', to: '2026-09-22' });
  });
});

describe('the Dashboard endpoints', () => {
  const USER = { id: 'u1', name: 'Reception', role: 'staff', activeRole: 'staff' } as never;
  const AGENCY = { id: 'u9', name: 'Agent', role: 'agency_user', activeRole: 'agency_user' } as never;

  function db() {
    const m: any = {
      appointment: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      appointmentEvent: { findMany: jest.fn().mockResolvedValue([]) },
      booking: { findMany: jest.fn().mockResolvedValue([]) },
      officeVisit: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      project: { findMany: jest.fn().mockResolvedValue([]) },
      customerLead: { findMany: jest.fn().mockResolvedValue([]) },
      // what the customer sight reads since 2026-12-10 (common/customer-sight.ts): a seller with no team
      employee: { findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn().mockResolvedValue({ id: 'e1', teamId: null, position: 'staff' }), findMany: jest.fn().mockResolvedValue([]) },
      team: { findMany: jest.fn().mockResolvedValue([]) },
      agency: { findMany: jest.fn().mockResolvedValue([]) },
    };
    return m;
  }
  // This service now takes the shared "whose work may I see" rule. These specs all act as one
  // person looking at their own data, so the stub resolves every target to the caller - the same
  // answer the real rule gives a plain salesperson. See common/work-visibility.ts.
  //
  // `levelFor` and `teamScope` were added on 2026-11-10 when the Dashboard's Today block started
  // including ordinary appointments as well as gallery ones. `self` is what the real rule returns
  // for this staff user, so these specs keep testing the narrowest case.
  const selfOnlyVisibility = {
    resolveTarget: async (u: { id: string }) => ({ userId: u.id }),
    levelFor: async () => 'self',
    teamScope: async () => null,
  } as never;
  const svc = (m: any) => new GalleryAppointmentService(m, { log: jest.fn() } as never, { emitChange: jest.fn() } as never, { emit: jest.fn() } as never, selfOnlyVisibility);

  /**
   * The intent of this test is unchanged and is the reason it is still here: the Dashboard must
   * NOT be narrowed to the caller's own gallery appointments. What changed on 2026-11-10 is the
   * shape — the block used to ask for `meetingMode: { not: null }` at the top level, which is also
   * why it read (0) for a team that books ordinary appointments. Gallery is now one branch of an
   * OR, still open to everybody, with the caller's own non-gallery appointments beside it.
   */
  it("today still shows every gallery appointment of the day — for everyone, not only one's own", async () => {
    const m = db();
    await svc(m).today(USER);
    const where = m.appointment.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ deletedAt: null });
    // The branch that keeps the gallery shared. Losing it would take a view away from every seller.
    expect(where.OR).toEqual(expect.arrayContaining([{ meetingMode: { not: null } }]));
    // and the caller's own appointments are what the ladder added, not a replacement
    expect(JSON.stringify(where.OR)).toContain('u1'); // USER.id — the const is cast to `never` above
    expect(m.appointment.count.mock.calls[0][0].where).toHaveProperty('originalDate'); // moved to another day
  });

  it('stats cover the same set as Today, and leave legacy deals out', async () => {
    const m = db();
    m.appointment.findMany.mockResolvedValue([{ id: 'a1', apptNo: 'APT-1', status: 'checked_in', leadId: 'L1', source: 'agency', directChannel: null, meetingMode: 'marina_office', saleId: 's1', startTime: now, checkInAt: now, postponeCount: 0 }]);
    const r = await svc(m).stats(USER, { from: '2026-09-01', to: '2026-09-22' });
    // Same shape as Today above: the two blocks sit on one page and must count the same thing.
    expect(m.appointment.findMany.mock.calls[0][0].where).toMatchObject({ deletedAt: null });
    expect(m.appointment.findMany.mock.calls[0][0].where.OR)
      .toEqual(expect.arrayContaining([{ meetingMode: { not: null } }]));
    // the last deal read: the first is the customer sight's own read of the caller's deals (2026-12-10)
    expect(m.booking.findMany.mock.calls.at(-1)[0].where).toMatchObject({ leadId: { in: ['L1'] }, deletedAt: null, dataScope: { not: 'legacy' } });
    expect(r).toMatchObject({ from: '2026-09-01', to: '2026-09-22', booked: 1, arrived: 1 });
  });

  it('agency accounts cannot read either', async () => {
    await expect(svc(db()).today(AGENCY)).rejects.toThrow();
    await expect(svc(db()).stats(AGENCY, {})).rejects.toThrow();
  });
});
