import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { GalleryAppointmentService } from './gallery-appointment.service';

const SALES = { id: 'u1', name: 'Anna', role: 'sales', activeRole: 'sales' } as never;
const READ_ONLY = { id: 'u7', name: 'Viewer', role: 'read_only', activeRole: 'read_only' } as never;
const AGENCY = { id: 'u8', name: 'Agent', role: 'agency_user', activeRole: 'agency_user' } as never;

const tomorrow = () => new Date(Date.now() + 24 * 3600_000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
const nextWeek = () => new Date(Date.now() + 7 * 24 * 3600_000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });

const BOOKING = () => ({
  meetingMode: 'marina_office', source: 'direct', directChannel: 'call', customerName: 'Ms. Kim', customerKind: 'new',
  purposes: ['buy_condo'], apptDate: tomorrow(), startTime: '14:00', saleId: 'u1', coSaleIds: ['u3'],
});

function row(over: Record<string, any> = {}) {
  const start = new Date(`${tomorrow()}T14:00:00+07:00`);
  return {
    id: 'a1', apptNo: 'APT-20260922-001', status: 'pending', meetingMode: 'marina_office', source: 'direct',
    directChannel: 'call', onlineChannel: null, agencyId: null, agency: null, leadId: null, customerName: 'Ms. Kim',
    contactPerson: null, contactPhone: null, bringsCustomer: null, customerKind: 'new', purposes: ['buy_condo'],
    projectIds: [], saleId: 'u1', sale: { id: 'u1', name: 'Anna' }, closerId: null, closer: null, coSaleIds: ['u3'],
    createdById: 'u1', createdBy: { id: 'u1', name: 'Anna' }, notes: null, cancelReason: null, postponeCount: 0,
    originalDate: null, originalStartTime: null, apptDate: new Date(`${tomorrow()}T00:00:00Z`),
    startTime: start, endTime: new Date(start.getTime() + 3600_000), createdAt: new Date(), deletedAt: null,
    ...over,
  };
}

function prismaMock(current = row()) {
  const db: any = {
    appointment: {
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn().mockResolvedValue(current),
      findMany: jest.fn().mockResolvedValue([current]),
      create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve(row({ ...data, id: 'a1' }))),
      update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve(row({ ...current, ...data, postponeCount: current.postponeCount + (data.postponeCount ? 1 : 0) }))),
    },
    appointmentEvent: { create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockImplementation(({ where }: any) => Promise.resolve((where.id.in as string[]).map((id) => ({ id, name: id })))) },
    agency: { findUnique: jest.fn().mockResolvedValue({ id: 'ag1' }), findMany: jest.fn().mockResolvedValue([]) },
    customerLead: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
    project: { findMany: jest.fn().mockResolvedValue([]) },
    booking: { findMany: jest.fn().mockResolvedValue([]) },
    // what the customer sight reads (common/customer-sight.ts, 2026-12-10): Anna is employee e1 and
    // leads no team
    employee: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue({ id: 'e1', teamId: null, position: 'sales' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    team: { findMany: jest.fn().mockResolvedValue([]) },
  };
  db.$transaction = jest.fn().mockImplementation((fn: any) => fn(db));
  return db;
}

const audit = { log: jest.fn().mockResolvedValue(undefined) } as never;
const realtime = { emitChange: jest.fn() } as never;
let outbox: { emit: jest.Mock };
beforeEach(() => { outbox = { emit: jest.fn().mockResolvedValue(1) }; });
// This service now takes the shared "whose work may I see" rule. These specs all act as one
// person looking at their own data, so the stub resolves every target to the caller - the same
// answer the real rule gives a plain salesperson. See common/work-visibility.ts.
const selfOnlyVisibility = { resolveTarget: async (u: { id: string }) => ({ userId: u.id }) } as never;
const make = (db: any) => new GalleryAppointmentService(db, audit, realtime, outbox as never, selfOnlyVisibility);
const sent = (key: string) => outbox.emit.mock.calls.filter((c) => c[0] === key);

describe('booking', () => {
  it('creates the appointment and writes a "created" history row, in one transaction', async () => {
    const db = prismaMock();
    await make(db).create(SALES, BOOKING() as never);
    const data = db.appointment.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      meetingMode: 'marina_office', source: 'direct', directChannel: 'call', agencyId: null, status: 'pending',
      apptType: 'marina_office', meetingType: 'gallery', createdById: 'u1', coSaleIds: ['u3'],
    });
    expect(data.startTime.toISOString()).toBe(new Date(`${tomorrow()}T14:00:00+07:00`).toISOString());
    expect(db.appointmentEvent.create.mock.calls[0][0].data).toMatchObject({ action: 'created', byUserId: 'u1' });
    expect(db.$transaction).toHaveBeenCalled();
  });

  it('refuses read-only and agency accounts', async () => {
    await expect(make(prismaMock()).create(READ_ONLY, BOOKING() as never)).rejects.toThrow(ForbiddenException);
    await expect(make(prismaMock()).create(AGENCY, BOOKING() as never)).rejects.toThrow(ForbiddenException);
  });

  it('refuses a salesperson who does not exist', async () => {
    const db = prismaMock();
    db.user.findMany.mockResolvedValue([]);
    await expect(make(db).create(SALES, BOOKING() as never)).rejects.toThrow(/salesperson was not found/);
  });

  it('fills a blank name and phone from the picked lead', async () => {
    const db = prismaMock();
    // Anna's own customer: a lead picked on the form must be in her sight (2026-12-10)
    db.customerLead.findUnique.mockResolvedValue({ id: 'l1', name: 'Lead Name', phone: null, mobile: '0812345678', ownerIds: ['e1'], closerIds: [], teamId: null });
    await make(db).create(SALES, { ...BOOKING(), customerName: '', leadId: 'l1' } as never);
    expect(db.appointment.create.mock.calls[0][0].data).toMatchObject({ leadId: 'l1', customerName: 'Lead Name', contactPhone: '0812345678' });
  });

  it('refuses a lead that is not the booker\'s customer — the form would copy its name and phone in (2026-12-10)', async () => {
    const db = prismaMock();
    db.customerLead.findUnique.mockResolvedValue({ id: 'l9', name: 'Somebody Else', phone: '0899999999', mobile: null, ownerIds: ['e9'], closerIds: [], teamId: null });
    await expect(make(db).create(SALES, { ...BOOKING(), customerName: '', leadId: 'l9' } as never)).rejects.toThrow(ForbiddenException);
    expect(db.appointment.create).not.toHaveBeenCalled();
  });

  it('never calls anything that writes to the Agency Matrix', async () => {
    // prisma, audit, realtime, outbox, work-visibility — no Matrix service at all; this documents
    // that on purpose. The count moved to 5 on 2026-11-02 when the shared "whose work may I see"
    // rule was injected (common/work-visibility.ts); what it guards is that a Matrix writer is not
    // among them, so the number is the cheap part and the comment is the claim.
    expect(GalleryAppointmentService.length).toBe(5);
  });

  it('tells the people assigned — but not the person who booked it for themself', async () => {
    const db = prismaMock();
    await make(db).create(SALES, { ...BOOKING(), closerId: 'u2' } as never);
    const [call] = sent('appointment_assigned');
    expect(call[1]).toEqual(['u2', 'u3']); // closer + co-sale; u1 booked it and is the salesperson
    expect(call[2]).toMatchObject({ refId: 'a1', link: '/appointments?appointment=a1' });
  });

  it('a failing notice never fails the booking', async () => {
    const db = prismaMock();
    outbox.emit.mockRejectedValue(new Error('LINE down'));
    await expect(make(db).create(SALES, BOOKING() as never)).resolves.toMatchObject({ id: 'a1' });
  });
});

describe('the alarm query', () => {
  it('looks only at open gallery appointments starting within the next 15 minutes', async () => {
    const now = new Date('2026-09-22T06:50:00Z');
    const db = prismaMock(row({ startTime: new Date('2026-09-22T07:00:00Z'), createdById: 'booker', saleId: 'u1', coSaleIds: ['u3'] }));
    const out = await make(db).dueAlarms(now);
    const where = db.appointment.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ meetingMode: { not: null }, deletedAt: null, status: { in: ['pending', 'confirmed'] } });
    expect(where.startTime.gt).toEqual(now);
    expect(where.startTime.lte).toEqual(new Date('2026-09-22T07:05:00Z'));
    expect(out).toHaveLength(1);
    expect(out[0].recipients).toEqual(['booker', 'u1', 'u3']);
    expect(out[0].message.title).toBe('⏰ Appointment in 10 min — 14:00');
  });
});

describe('postpone', () => {
  it('moves the time, keeps the first booked time, counts it, and records the reason', async () => {
    const current = row();
    const db = prismaMock(current);
    await make(db).postpone(SALES, 'a1', { apptDate: nextWeek(), startTime: '10:00', reason: 'Customer is travelling' });
    const data = db.appointment.update.mock.calls[0][0].data;
    expect(data.startTime.toISOString()).toBe(new Date(`${nextWeek()}T10:00:00+07:00`).toISOString());
    // same length as before (1 hour) when no new end time is given
    expect(data.endTime.getTime() - data.startTime.getTime()).toBe(3600_000);
    expect(data.originalStartTime).toEqual(current.startTime);
    expect(data.postponeCount).toEqual({ increment: 1 });
    const ev = db.appointmentEvent.create.mock.calls[0][0].data;
    expect(ev).toMatchObject({ action: 'postponed', reason: 'Customer is travelling', byUserId: 'u1' });
    expect(ev.changes.apptDate).toEqual([tomorrow(), nextWeek()]);
    // the co-sale is told, with the reason; the person who postponed it is not
    const [call] = sent('appointment_changed');
    expect(call[1]).toEqual(['u3']);
    expect(call[2].refId).toBe('a1:postponed:1');
    expect(call[2].body).toContain('Reason: Customer is travelling');
  });

  it('keeps the ORIGINAL first time on a second postpone', async () => {
    const first = new Date('2026-09-01T07:00:00Z');
    const db = prismaMock(row({ postponeCount: 1, originalStartTime: first, originalDate: new Date('2026-09-01T00:00:00Z') }));
    await make(db).postpone(SALES, 'a1', { apptDate: nextWeek(), startTime: '10:00', reason: 'Again' });
    expect(db.appointment.update.mock.calls[0][0].data.originalStartTime).toEqual(first);
  });

  it('needs a reason and a new time', async () => {
    await expect(make(prismaMock()).postpone(SALES, 'a1', { apptDate: nextWeek(), startTime: '10:00', reason: ' ' })).rejects.toThrow(/reason/);
    await expect(make(prismaMock()).postpone(SALES, 'a1', { apptDate: tomorrow(), startTime: '14:00', reason: 'x' })).rejects.toThrow(/same date and time/);
  });

  it('cannot postpone a cancelled appointment', async () => {
    const db = prismaMock(row({ status: 'cancelled' }));
    await expect(make(db).postpone(SALES, 'a1', { apptDate: nextWeek(), startTime: '10:00', reason: 'x' })).rejects.toThrow(BadRequestException);
  });
});

describe('cancel and no-show', () => {
  it('cancel stores the reason on the row and in the history', async () => {
    const db = prismaMock();
    await make(db).cancel(SALES, 'a1', { reason: 'Changed their mind' });
    expect(db.appointment.update.mock.calls[0][0].data).toEqual({ status: 'cancelled', cancelReason: 'Changed their mind' });
    expect(db.appointmentEvent.create.mock.calls[0][0].data).toMatchObject({ action: 'cancelled', reason: 'Changed their mind' });
    expect(sent('appointment_changed')[0][2]).toMatchObject({ refId: 'a1:cancelled' });
  });

  it('a no-show sends no notice', async () => {
    const started = new Date(Date.now() - 3600_000);
    await make(prismaMock(row({ startTime: started, endTime: started }))).noShow(SALES, 'a1', {});
    expect(outbox.emit).not.toHaveBeenCalled();
  });

  it('cancel without a reason is refused', async () => {
    await expect(make(prismaMock()).cancel(SALES, 'a1', { reason: '' })).rejects.toThrow(/reason/);
  });

  it('no-show only once the appointment has started', async () => {
    await expect(make(prismaMock()).noShow(SALES, 'a1', {})).rejects.toThrow(/not started yet/);
    const started = new Date(Date.now() - 3600_000);
    const db = prismaMock(row({ startTime: started, endTime: new Date(started.getTime() + 3600_000) }));
    await make(db).noShow(SALES, 'a1', {});
    expect(db.appointment.update.mock.calls[0][0].data).toEqual({ status: 'no_show' });
  });
});

describe('edit', () => {
  it('records who changed what, before and after', async () => {
    const db = prismaMock();
    await make(db).update(SALES, 'a1', { saleId: 'u2' } as never);
    const ev = db.appointmentEvent.create.mock.calls[0][0].data;
    expect(ev.action).toBe('reassigned');
    expect(ev.changes).toEqual({ saleId: ['u1', 'u2'] });
    // only the newly added salesperson hears "booked for you"
    expect(sent('appointment_assigned')[0][1]).toEqual(['u2']);
  });

  it('refuses a date or time change — that is a postpone', async () => {
    await expect(make(prismaMock()).update(SALES, 'a1', { apptDate: nextWeek(), startTime: '10:00' } as never)).rejects.toThrow(/use Postpone/);
  });

  it('writes nothing when nothing changed', async () => {
    const db = prismaMock();
    await make(db).update(SALES, 'a1', {} as never);
    expect(db.appointment.update).not.toHaveBeenCalled();
    expect(db.appointmentEvent.create).not.toHaveBeenCalled();
  });

  it('does not open an appointment from the old form', async () => {
    const db = prismaMock(row({ meetingMode: null }));
    await expect(make(db).update(SALES, 'a1', {} as never)).rejects.toThrow(/old form/);
  });
});

describe('lead options', () => {
  it('marks a lead with a Sold Deal as an existing customer', async () => {
    const db = prismaMock();
    db.customerLead.findMany.mockResolvedValue([
      { id: 'l1', name: 'Bought', phone: null, mobile: '081', leadType: 'online', onlineChannel: 'facebook', agencyId: null },
      { id: 'l2', name: 'Browsing', phone: '02', mobile: null, leadType: 'call', onlineChannel: null, agencyId: null },
    ]);
    db.booking.findMany.mockResolvedValue([{ leadId: 'l1' }]);
    const out = await make(db).leadOptions(SALES, 'lee');
    expect(out.map((l) => [l.id, l.customerKind])).toEqual([['l1', 'existing'], ['l2', 'new']]);
    // the last read: the first is the customer sight's own read of Anna's deals (2026-12-10)
    expect(db.booking.findMany.mock.calls.at(-1)[0].where).toMatchObject({ soldAt: { not: null }, deletedAt: null });
  });

  it('needs at least 2 letters', async () => {
    expect(await make(prismaMock()).leadOptions(SALES, 'a')).toEqual([]);
  });
});
