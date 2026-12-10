import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ArrivalSource, arrivalEntryType, arrivalError, cleanArrival, undoArrivalError, visitFromArrival,
} from './gallery.rules';
import { arrivedMessage } from './gallery-notify.rules';
import { GalleryAppointmentService } from './gallery-appointment.service';
import { OfficeVisitService } from '../office-visit/office-visit.service';
import { WorkVisibilityService } from '../common/work-visibility';

const now = new Date('2026-09-22T06:55:00Z'); // 13:55 Bangkok
const start = new Date('2026-09-22T07:00:00Z'); // 14:00 Bangkok

const source = (over: Partial<ArrivalSource> = {}): ArrivalSource => ({
  id: 'a1', source: 'agency', directChannel: null, onlineChannel: null, meetingMode: 'marina_office',
  agencyId: 'ag1', leadId: null, contactPerson: 'Khun Nok', contactPhone: '081', purposes: ['buy_condo'],
  projectIds: [], saleId: 's1', closerId: 'c1', coSaleIds: ['co1'], ...over,
});
const ctx = { agencyName: 'ABC Property', leadName: null, projectNames: [] as string[], arrivedById: 'recept', now };

describe('arrival — what the visit is recorded as', () => {
  it('uses the office-visit entry types CRM 360 sorts by', () => {
    expect(arrivalEntryType({ source: 'agency', directChannel: null })).toBe('agency_appointment');
    expect(arrivalEntryType({ source: 'direct', directChannel: 'online' })).toBe('online');
    expect(arrivalEntryType({ source: 'direct', directChannel: 'call' })).toBe('direct_call');
  });

  it('an agency bringing a customer: purposes follow the entry type, everyone who works it gets the report', () => {
    const v = visitFromArrival(source(), { bringsCustomer: 'yes', customerName: 'Mr. Lee', customerKind: 'new' }, ctx);
    expect(v).toMatchObject({
      purpose: 'agency_appointment,buy_condo', agencyId: 'ag1', broughtCustomer: 'yes', customerKind: 'new',
      customerName: 'Mr. Lee', saleIds: ['s1', 'c1', 'co1'], saleId: 's1', createdById: 'recept',
      location: 'office', status: 'checked_in', appointmentId: 'a1', meetingMode: 'marina_office', onlineChannel: null,
    });
  });

  it('an agency without a customer is recorded under the contact person', () => {
    const v = visitFromArrival(source(), { bringsCustomer: 'no', customerName: null, customerKind: null }, ctx);
    expect(v).toMatchObject({ broughtCustomer: 'no', customerKind: null, customerName: 'Khun Nok' });
  });

  it('a direct Online customer keeps the channel and never an agency', () => {
    const v = visitFromArrival(
      source({ source: 'direct', directChannel: 'online', onlineChannel: 'facebook', agencyId: null, leadId: 'l1' }),
      { bringsCustomer: null, customerName: null, customerKind: 'existing' },
      { ...ctx, leadName: 'Ms. Kim' },
    );
    expect(v).toMatchObject({ purpose: 'online,buy_condo', onlineChannel: 'facebook', agencyId: null, broughtCustomer: null, customerName: 'Ms. Kim', leadId: 'l1', customerKind: 'existing' });
  });

  it('a direct Call customer is a direct_call visit with no channel', () => {
    const v = visitFromArrival(source({ source: 'direct', directChannel: 'call', agencyId: null }), { bringsCustomer: null, customerName: 'Mr. Tan', customerKind: 'new' }, ctx);
    expect(v).toMatchObject({ purpose: 'direct_call,buy_condo', onlineChannel: null, agencyId: null });
  });

  it('a Project Visit is recorded at the project, with the projects visited', () => {
    const v = visitFromArrival(source({ meetingMode: 'project_visit', projectIds: ['p1', 'p2'] }),
      { bringsCustomer: 'no', customerName: null, customerKind: null }, { ...ctx, projectNames: ['The Cloud', 'Harmonia'] });
    expect(v).toMatchObject({ location: 'project', locationDetail: 'The Cloud, Harmonia', visitProjectIds: ['p1', 'p2'], meetingMode: 'project_visit' });
  });
});

describe('arrival — what the door confirms', () => {
  const booked = { source: 'agency', bringsCustomer: 'no', customerName: null, customerKind: null };

  it('records what actually happened: said no customer, came with one', () => {
    expect(cleanArrival(booked, { bringsCustomer: 'yes', customerName: 'Mr. Lee', customerKind: 'existing' }))
      .toEqual({ confirmed: { bringsCustomer: 'yes', customerName: 'Mr. Lee', customerKind: 'existing' } });
  });

  it('keeps the booked answers when nothing is sent', () => {
    expect(cleanArrival({ ...booked, bringsCustomer: 'yes', customerName: 'Mr. Lee', customerKind: 'new' }, {}))
      .toEqual({ confirmed: { bringsCustomer: 'yes', customerName: 'Mr. Lee', customerKind: 'new' } });
  });

  it('needs new or existing whenever there is a customer', () => {
    expect(cleanArrival(booked, { bringsCustomer: 'yes' })).toHaveProperty('error');
    expect(cleanArrival({ source: 'direct', bringsCustomer: null, customerName: 'x', customerKind: null }, {})).toHaveProperty('error');
  });
});

describe('arrival — when it can be pressed', () => {
  it('only on the appointment day, while it is open', () => {
    expect(arrivalError({ status: 'pending', startTime: start }, now)).toBeNull();
    expect(arrivalError({ status: 'pending', startTime: new Date('2026-09-23T07:00:00Z') }, now)).toMatch(/postpone it to today first/);
    expect(arrivalError({ status: 'checked_in', startTime: start }, now)).toBe('This arrival is already recorded.');
    expect(arrivalError({ status: 'cancelled', startTime: start }, now)).toMatch(/cannot be marked as arrived/);
  });

  it('a late customer can still arrive after the start time the same day', () => {
    expect(arrivalError({ status: 'pending', startTime: start }, new Date('2026-09-22T11:00:00Z'))).toBeNull();
  });

  it('undo: managers only, same day, report not started', () => {
    const visit = { visitAt: now, note: null, result: null };
    expect(undoArrivalError('manager', visit, now)).toBeNull();
    expect(undoArrivalError('sales', visit, now)).toMatch(/manager/);
    expect(undoArrivalError('admin', visit, new Date('2026-09-23T03:00:00Z'))).toMatch(/same day/);
    expect(undoArrivalError('admin', { ...visit, note: 'Talked about prices' }, now)).toMatch(/already been started/);
    expect(undoArrivalError('admin', null, now)).toMatch(/no visit/);
  });

  it('the notice points to My Day and names the meeting', () => {
    const m = arrivedMessage({
      id: 'a1', startTime: start, meetingMode: 'online_meeting', source: 'direct', directChannel: 'online', agency: null,
      customerName: 'Ms. Kim', bringsCustomer: null, purposes: [], projects: [], sale: null,
    }, 'OV-1');
    expect(m).toMatchObject({ title: '🟢 Online meeting started', link: '/my-day', refId: 'a1:arrived:OV-1' });
  });
});

// ── the service ──────────────────────────────────────────────────────────────────

const SALES = { id: 'recept', name: 'Reception', role: 'staff', activeRole: 'staff' } as never;
const MANAGER = { id: 'm1', name: 'Manager', role: 'manager', activeRole: 'manager' } as never;
const CLOSER = { id: 'c1', name: 'Closer', role: 'closer', activeRole: 'closer' } as never;
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });

function apptRow(over: Record<string, any> = {}) {
  const s = new Date(`${today()}T12:00:00+07:00`); // noon today, Bangkok — never crosses midnight in a test run
  return {
    id: 'a1', apptNo: 'APT-1', status: 'pending', meetingMode: 'marina_office', source: 'agency', directChannel: null,
    onlineChannel: null, agencyId: 'ag1', agency: { id: 'ag1', name: 'ABC Property', code: 'AB' }, leadId: null,
    customerName: 'Mr. Lee', contactPerson: 'Khun Nok', contactPhone: '081', bringsCustomer: 'yes', customerKind: 'new',
    purposes: ['buy_condo'], projectIds: [], saleId: 's1', sale: { id: 's1', name: 'Anna' }, closerId: null, closer: null,
    coSaleIds: ['co1'], createdById: 'booker', createdBy: { id: 'booker', name: 'Booker' }, notes: null, cancelReason: null,
    postponeCount: 0, originalDate: null, originalStartTime: null, apptDate: new Date(`${today()}T00:00:00Z`),
    startTime: s, endTime: new Date(s.getTime() + 3600_000), checkInAt: null, createdAt: new Date(), deletedAt: null, ...over,
  };
}

function db(appt = apptRow(), liveVisit: any = null) {
  const m: any = {
    appointment: {
      findFirst: jest.fn().mockResolvedValue(appt),
      findMany: jest.fn().mockResolvedValue([appt]),
      update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ ...appt, ...data })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    appointmentEvent: { create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]) },
    officeVisit: {
      count: jest.fn().mockResolvedValue(4),
      create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'v1', visitNo: data.visitNo })),
      findFirst: jest.fn().mockResolvedValue(liveVisit),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    customerLead: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), update: jest.fn().mockResolvedValue({}) },
    project: { findMany: jest.fn().mockResolvedValue([]) },
    // What the customer sight reads (common/customer-sight.ts, 2026-12-10). The closer c1 is the
    // leader SET ON team-a, which holds s9; everybody else is a plain seller with no team.
    employee: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockImplementation(async ({ where }: any) => (where.userId === 'c1'
        ? { id: 'e-c1', teamId: 'team-a', position: 'closer' }
        : { id: 'e-x', teamId: null, position: 'sales' })),
      findMany: jest.fn().mockResolvedValue([{ id: 'e-s9', userId: 's9' }, { id: 'e-c1', userId: 'c1' }]),
    },
    team: { findMany: jest.fn().mockImplementation(async ({ where }: any) => (where.leaderId === 'e-c1' ? [{ id: 'team-a' }] : [])) },
    booking: { findMany: jest.fn().mockResolvedValue([]) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
  };
  m.$transaction = jest.fn().mockImplementation((fn: any) => fn(m));
  return m;
}

const audit = { log: jest.fn().mockResolvedValue(undefined) } as never;
const realtime = { emitChange: jest.fn() } as never;
let outbox: { emit: jest.Mock };
beforeEach(() => { outbox = { emit: jest.fn().mockResolvedValue(1) }; });
/**
 * The REAL "whose work may I see" rule, over a prisma stub for the team lookup — because the My Day
 * test below is about exactly that rule, and a stub that always answers "yourself" would assert
 * nothing. `team-a` holds the closer and `s9`. See common/work-visibility.ts.
 */
const visibility = new WorkVisibilityService({
  employee: {
    // resolveEmployee: user.employeeId (findUnique) then Employee.userId / name (findFirst)
    findUnique: async () => null,
    findFirst: async ({ where }: { where: { userId?: string } }) =>
      (where.userId === 'c1'
        ? { id: 'e-c1', teamId: 'team-a', position: 'closer' }
        : { id: 'e-x', teamId: null, position: 'sales' }),
    findMany: async () => [{ userId: 's9', id: 'e-s9' }, { userId: 'c1', id: 'e-c1' }],
  },
  // Team.leaderId — the team somebody LEADS, which teamScope unions with the one they belong to.
  team: { findMany: async () => [] },
} as never);
const svc = (m: any) => new GalleryAppointmentService(m, audit, realtime, outbox as never, visibility as never);

describe('pressing "Customer arrived"', () => {
  it('creates the visit, marks the appointment arrived and records it — in one transaction', async () => {
    const m = db();
    await svc(m).arrive(SALES, 'a1', { bringsCustomer: 'yes', customerName: 'Mr. Lee', customerKind: 'existing' });
    expect(m.$transaction).toHaveBeenCalled();
    const visit = m.officeVisit.create.mock.calls[0][0].data;
    expect(visit).toMatchObject({ purpose: 'agency_appointment,buy_condo', saleIds: ['s1', 'co1'], appointmentId: 'a1', customerKind: 'existing', createdById: 'recept' });
    expect(visit.visitNo).toMatch(/^OV-\d{8}-005$/);
    expect(m.appointment.update.mock.calls[0][0].data).toMatchObject({ status: 'checked_in' });
    const ev = m.appointmentEvent.create.mock.calls[0][0].data;
    expect(ev).toMatchObject({ action: 'arrived', byUserId: 'recept' });
    expect(ev.changes.customerKind).toEqual(['new', 'existing']); // what the door corrected is kept
  });

  it('tells the salesperson and co-sales the customer is here', async () => {
    const m = db();
    await svc(m).arrive(SALES, 'a1', {});
    const call = outbox.emit.mock.calls.find((c) => c[0] === 'appointment_arrived')!;
    expect(call[1]).toEqual(['s1', 'co1']);
    expect(call[2].link).toBe('/my-day');
  });

  it('a second press is refused, not recorded twice', async () => {
    const m = db(apptRow(), { id: 'v1', visitNo: 'OV-1', visitAt: new Date(), note: null, result: null });
    m.$transaction.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x', meta: { target: ['appointment_id'] } }));
    await expect(svc(m).arrive(SALES, 'a1', {})).rejects.toThrow('This arrival is already recorded.');
  });

  it('refuses an appointment that is not for today', async () => {
    const tomorrow = new Date(Date.now() + 26 * 3600_000);
    const m = db(apptRow({ startTime: tomorrow, endTime: tomorrow }));
    await expect(svc(m).arrive(SALES, 'a1', {})).rejects.toThrow(/postpone it to today first/);
    expect(m.officeVisit.create).not.toHaveBeenCalled();
  });
});

describe('undoing an arrival', () => {
  const visit = () => ({ id: 'v1', visitNo: 'OV-1', visitAt: new Date(), note: null, result: null, status: 'checked_in' });

  it('soft-deletes the visit with the reason and opens the appointment again', async () => {
    const m = db(apptRow({ status: 'checked_in', checkInAt: new Date() }), visit());
    await svc(m).undoArrival(MANAGER, 'a1', { reason: 'Pressed on the wrong appointment' });
    expect(m.officeVisit.update.mock.calls[0][0]).toMatchObject({
      where: { id: 'v1' }, data: { deletedById: 'm1', deleteReason: 'Arrival undone: Pressed on the wrong appointment' },
    });
    expect(m.appointment.update.mock.calls[0][0].data).toEqual({ status: 'pending', checkInAt: null });
    expect(m.appointmentEvent.create.mock.calls[0][0].data).toMatchObject({ action: 'arrival_undone', reason: 'Pressed on the wrong appointment' });
  });

  it('is refused for a salesperson, and once the report is started', async () => {
    await expect(svc(db(apptRow({ status: 'checked_in' }), visit())).undoArrival(SALES, 'a1', { reason: 'x' })).rejects.toThrow(BadRequestException);
    const started = { ...visit(), note: 'Discussed the price list' };
    await expect(svc(db(apptRow({ status: 'checked_in' }), started)).undoArrival(MANAGER, 'a1', { reason: 'x' })).rejects.toThrow(/already been started/);
  });
});

describe('My Day list', () => {
  it("shows today's appointments I booked or work on, never cancelled ones", async () => {
    const m = db();
    await svc(m).myDay(SALES);
    const where = m.appointment.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ deletedAt: null, status: { not: 'cancelled' } });
    expect(where.OR).toEqual([{ createdById: 'recept' }, { saleId: 'recept' }, { closerId: 'recept' }, { coSaleIds: { has: 'recept' } }]);
  });

  /**
   * It asked for `meetingMode: { not: null }` until 2026-11-11, and that is what this now pins the
   * absence of.
   *
   * Only gallery appointments reached the list, so a person with an appointment booked from the old
   * U/V/C/B form read "Today's Appointments (0)" above the words "Appointments you booked or are
   * assigned to show here on their day" — a heading and an empty state that were both false for
   * them. Same bug the Dashboard card had before #315.
   *
   * The clause above is what keeps this from being a widening of ACCESS: the OR is unchanged, so
   * the extra rows are all the caller's own.
   */
  it('including the ones from the old form, which is what it was missing', async () => {
    const m = db();
    await svc(m).myDay(SALES);
    const where = m.appointment.findMany.mock.calls[0][0].where;
    expect(where.meetingMode).toBeUndefined();
    expect(Object.keys(where).sort()).toEqual(['OR', 'apptDate', 'deletedAt', 'status']);
  });

  it("who may look at someone else's — the shared rule, not a copy of it", async () => {
    // Rewritten 2026-11-02: a closer leads a team and sees it (owner). The old version asserted
    // "only a manager", which is the behaviour that was changed — see common/work-visibility.ts.
    // Rewritten again 2026-12-10 (owner: "every seller can only see this customer and agency
    // list"): the team is opened by being the leader SET ON it (Team.leaderId), read through the
    // shared customer sight, not by the closer role — see the next test.
    const m = db();
    await svc(m).myDay(SALES, 's9');
    expect(m.appointment.findMany.mock.calls[0][0].where.OR[0]).toEqual({ createdById: 'recept' });

    await svc(m).myDay(MANAGER, 's9');
    expect(m.appointment.findMany.mock.calls[1][0].where.OR[0]).toEqual({ createdById: 's9' });

    // s9 is on the closer's team
    await svc(m).myDay(CLOSER, 's9');
    expect(m.appointment.findMany.mock.calls[2][0].where.OR[0]).toEqual({ createdById: 's9' });

    // and somebody who is not falls back to the closer's own list rather than being shown wrongly
    await svc(m).myDay(CLOSER, 'stranger');
    expect(m.appointment.findMany.mock.calls[3][0].where.OR[0]).toEqual({ createdById: 'c1' });
  });

  it('a closer who does not LEAD the team gets their own day, whatever their role says (2026-12-10)', async () => {
    const m = db();
    m.team.findMany.mockResolvedValue([]);
    await svc(m).myDay(CLOSER, 's9');
    expect(m.appointment.findMany.mock.calls[0][0].where.OR[0]).toEqual({ createdById: 'c1' });
  });
});

describe('deleting the office visit an arrival made', () => {
  it('opens the appointment again and says why in its history', async () => {
    const m = db();
    m.officeVisit.findUnique.mockResolvedValue({ id: 'v1', createdById: 'recept', agencyId: 'ag1', deletedAt: null, appointmentId: 'a1', visitNo: 'OV-1' });
    const ov = new OfficeVisitService(m, realtime, audit, {} as never, {} as never);
    await ov.remove('v1', 'recept', 'staff', 'Duplicate');
    expect(m.appointment.updateMany).toHaveBeenCalledWith({ where: { id: 'a1', status: 'checked_in' }, data: { status: 'pending', checkInAt: null } });
    expect(m.appointmentEvent.create.mock.calls[0][0].data).toMatchObject({ action: 'arrival_undone', reason: 'Office visit OV-1 deleted: Duplicate' });
  });

  it('an ordinary office visit is deleted as before, touching no appointment', async () => {
    const m = db();
    m.officeVisit.findUnique.mockResolvedValue({ id: 'v2', createdById: 'recept', agencyId: null, deletedAt: null, appointmentId: null, visitNo: 'OV-2' });
    await new OfficeVisitService(m, realtime, audit, {} as never, {} as never).remove('v2', 'recept', 'staff', 'Typo');
    expect(m.appointment.updateMany).not.toHaveBeenCalled();
  });
});
