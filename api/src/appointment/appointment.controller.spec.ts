import { BadRequestException } from '@nestjs/common';
import { AppointmentController } from './appointment.controller';

// The old U/V/C/B endpoints after Gallery Appointments: they must not half-handle a gallery row,
// must still demand an agency for an old one, and a cancellation now needs a reason.

const OLD = { id: 'a1', agencyId: 'ag1', meetingMode: null, createdById: 'u1', saleId: 'u1', status: 'pending', deletedAt: null };
const GALLERY = { ...OLD, id: 'g1', agencyId: null, meetingMode: 'marina_office' };

function make(appt: Record<string, unknown> | null) {
  const db: any = {
    appointment: {
      findFirst: jest.fn().mockResolvedValue(appt),
      update: jest.fn().mockResolvedValue({ ...appt }),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    // The calendar merges four sources again (owner, 2026-10-26) — #acal1 had fed three of them in
    // as `Promise.resolve([])`, so this fake only ever needed `appointment`.
    visitPlan: { findMany: jest.fn().mockResolvedValue([]) },
    officeVisit: { findMany: jest.fn().mockResolvedValue([]) },
    task: { findMany: jest.fn().mockResolvedValue([]) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const matrix = { syncFromAppointment: jest.fn().mockResolvedValue(undefined) };
  // `self` by default: the narrowest level, so a test that forgets to set one cannot pass by
  // accident on a caller who is allowed to see everything.
  const visibility: any = {
    levelFor: jest.fn().mockResolvedValue('self'),
    teamScope: jest.fn().mockResolvedValue(null),
  };
  const ctrl = new AppointmentController(db, { emitChange: jest.fn() } as never, { log: jest.fn() } as never, matrix as never, visibility, {} as never);
  return { ctrl, db, matrix, visibility };
}

const USER = { id: 'u1', role: 'sales' } as never;

describe('old appointment endpoints', () => {
  it('refuse a gallery appointment on every action that would change it', async () => {
    const { ctrl, db } = make(GALLERY);
    await expect(ctrl.update('g1', 'u1', 'admin', { notes: 'x' })).rejects.toThrow(/gallery appointment/);
    await expect(ctrl.cancel('g1', 'u1', 'admin', { reason: 'x' })).rejects.toThrow(/gallery appointment/);
    await expect(ctrl.checkIn('g1', 'u1', {})).rejects.toThrow(/gallery appointment/);
    await expect(ctrl.complete('g1', 'u1')).rejects.toThrow(/gallery appointment/);
    await expect(ctrl.noShow('g1', 'u1', {})).rejects.toThrow(/gallery appointment/);
    await expect(ctrl.confirm('g1', 'u1')).rejects.toThrow(/gallery appointment/);
    expect(db.appointment.update).not.toHaveBeenCalled();
  });

  it('cancelling needs a reason now', async () => {
    const { ctrl, db } = make(OLD);
    await expect(ctrl.cancel('a1', 'u1', 'admin', { reason: '  ' })).rejects.toThrow(BadRequestException);
    await ctrl.cancel('a1', 'u1', 'admin', { reason: 'Agency postponed their trip' });
    expect(db.appointment.update.mock.calls[0][0].data).toEqual({ status: 'cancelled', cancelReason: 'Agency postponed their trip' });
  });

  it('still require an agency on the old form — an empty one would break the foreign key', async () => {
    const { ctrl, db } = make(OLD);
    await expect(ctrl.create('u1', { agencyId: '' })).rejects.toThrow(/Choose the agency/);
    await expect(ctrl.update('a1', 'u1', 'admin', { agencyId: '' })).rejects.toThrow(/Choose the agency/);
    expect(db.appointment.create).not.toHaveBeenCalled();
  });

  it('an edit cannot turn an old appointment into a gallery one', async () => {
    const { ctrl, db } = make(OLD);
    await ctrl.update('a1', 'u1', 'admin', { notes: 'x', meetingMode: 'marina_office', source: 'direct', coSaleIds: ['u9'] });
    const data = db.appointment.update.mock.calls[0][0].data;
    expect(data.meetingMode).toBeUndefined();
    expect(data.source).toBeUndefined();
    expect(data.coSaleIds).toBeUndefined();
    expect(data.notes).toBe('x');
  });
});

/**
 * `GET /appointments/:id` is scoped by who is asking (2026-11-11).
 *
 * It took no caller at all and returned the report, the attachments and the agency's phone to
 * anyone signed in who could name an id. Nothing linked to it until #323 gave it a caller.
 *
 * Rewritten for the owner's rule of 2026-12-10 ("every seller can only see this customer and agency
 * list, only if we add him to deals he can see and join activities"): the scope is the customer sight
 * (appointment-access.ts on common/customer-sight.ts), so the closer ROLE no longer opens a team —
 * only the leader set on one does — and a gallery slot of somebody else's customer opens blanked.
 */
describe('reading one appointment', () => {
  const whereOf = (db: any) => db.appointment.findFirst.mock.calls.at(-1)[0].where;
  /** What the shared sight reads: the employee, the teams they lead, their deals, customers and agencies. */
  const sightDb = (db: any, o: { led?: string[]; members?: { id: string; userId: string }[]; deals?: { leadId: string | null; agencyId: string | null }[]; leads?: string[]; agencies?: string[] } = {}) => {
    db.employee = {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue({ id: 'e1', teamId: 't-own', position: 'sales' }),
      findMany: jest.fn().mockResolvedValue(o.members ?? []),
    };
    db.team = { findMany: jest.fn().mockResolvedValue((o.led ?? []).map((id) => ({ id }))) };
    db.booking = { findMany: jest.fn().mockResolvedValue(o.deals ?? []) };
    db.customerLead = { findMany: jest.fn().mockResolvedValue((o.leads ?? []).map((id) => ({ id }))) };
    db.agency.findMany = jest.fn().mockResolvedValue((o.agencies ?? []).map((id) => ({ id })));
    return db;
  };
  const as = (role: string) => ({ id: 'u1', role, activeRole: role }) as never;

  it('asks the database for a row this person may see, not for the row and then permission', async () => {
    const { ctrl, db } = make(OLD);
    sightDb(db);
    await ctrl.findOne('a1', USER);
    const where = whereOf(db);
    expect(where.id).toBe('a1');
    expect(where.deletedAt).toBeNull();
    expect(where.OR).toEqual([
      { meetingMode: { not: null } },
      { saleId: { in: ['u1'] } },
      { closerId: { in: ['u1'] } },
      { createdById: { in: ['u1'] } },
      { coSaleIds: { hasSome: ['u1'] } },
      { participantIds: { hasSome: ['u1'] } },
    ]);
  });

  it('answers NOT FOUND, not FORBIDDEN, for an appointment outside that scope', async () => {
    // A 403 would confirm the id is real, which is the one fact an id-guesser is after. The filter
    // is in the WHERE, so "not yours" and "not there" are the same answer.
    const { ctrl, db } = make(null);
    sightDb(db);
    await expect(ctrl.findOne('someone-elses-id', USER)).rejects.toThrow('Appointment not found');
  });

  it('adds no clause at all for a manager, and reads nothing to decide it', async () => {
    const { ctrl, db } = make(OLD);
    sightDb(db);
    await ctrl.findOne('a1', as('manager'));
    expect(whereOf(db).OR).toBeUndefined();
    expect(db.booking.findMany).not.toHaveBeenCalled();
    // Control: the same call DOES add one for a salesperson, so this is about the role.
    const second = make(OLD);
    sightDb(second.db);
    await second.ctrl.findOne('a1', USER);
    expect(whereOf(second.db).OR).toBeDefined();
  });

  it('the closer ROLE alone no longer opens a team (2026-12-10)', async () => {
    const { ctrl, db } = make(OLD);
    sightDb(db, { members: [{ id: 'e2', userId: 'u2' }] }); // a team exists, but they do not lead it
    await ctrl.findOne('a1', as('closer'));
    expect(whereOf(db).OR).toContainEqual({ saleId: { in: ['u1'] } });
  });

  it('the leader set on a team sees that team\'s appointments, whatever their role', async () => {
    const { ctrl, db } = make(OLD);
    sightDb(db, { led: ['t1'], members: [{ id: 'e2', userId: 'u2' }, { id: 'e3', userId: 'u3' }] });
    await ctrl.findOne('a1', USER);
    expect(whereOf(db).OR).toContainEqual({ saleId: { in: ['u1', 'u2', 'u3'] } });
  });

  it('"join activities": the appointments of their deals\' customers and agencies, and their own', async () => {
    const { ctrl, db } = make(OLD);
    sightDb(db, { deals: [{ leadId: 'L-deal', agencyId: 'A-deal' }], leads: ['L-own'], agencies: ['A-own'] });
    await ctrl.findOne('a1', USER);
    const or = whereOf(db).OR;
    expect(or).toContainEqual({ leadId: { in: ['L-deal', 'L-own'] } });
    expect(or).toContainEqual({ agencyId: { in: ['A-deal', 'A-own'] } });
  });

  it('keeps every gallery slot findable, and blanks the customer of one that is not theirs', async () => {
    const theirs = { ...GALLERY, saleId: 'u9', createdById: 'u9', customerName: 'Mr Somchai', contactPerson: 'Somchai', contactPhone: '0812345678', notes: 'VIP', leadId: 'L9', agency: { id: 'ag9', name: 'Rival Agency' }, report: { x: 1 }, attachments: [{ id: 'f' }] };
    const { ctrl, db } = make(theirs);
    sightDb(db);
    const out: any = await ctrl.findOne('g1', USER);
    expect(whereOf(db).OR[0]).toEqual({ meetingMode: { not: null } });
    expect(out).toMatchObject({ id: 'g1', identityHidden: true, customerName: null, contactPerson: null, contactPhone: null, notes: null, leadId: null, agency: null, report: null, attachments: [] });
    // the slot itself is still there: when, what kind, who works it
    expect(out.meetingMode).toBe('marina_office');
    expect(out.saleId).toBe('u9');
  });

  it('their own gallery appointment opens in full', async () => {
    const mine = { ...GALLERY, customerName: 'Mr Somchai', contactPhone: '0812345678' };
    const { ctrl, db } = make(mine);
    sightDb(db);
    const out: any = await ctrl.findOne('g1', USER);
    expect(out.identityHidden).toBeUndefined();
    expect(out.customerName).toBe('Mr Somchai');
  });
});

describe('calendar with a Direct Customer appointment', () => {
  it('titles it with the customer instead of crashing on the missing agency', async () => {
    const start = new Date('2026-09-22T07:00:00Z');
    const { ctrl, db } = make(null);
    db.appointment.findMany.mockResolvedValue([{
      ...GALLERY, apptDate: new Date('2026-09-22T00:00:00Z'), startTime: start, endTime: start, apptType: 'marina_office',
      meetingType: 'gallery', customerName: 'Ms. Kim', contactPerson: null, agency: null, sale: null, closer: null,
    }]);
    const out = await ctrl.calendar('2026-09-01', '2026-09-30', 'kim');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ title: 'Ms. Kim', agencyName: null, meetingMode: 'marina_office' });
  });

  it('merges all four sources again, not appointments alone', async () => {
    // #acal1 fed visits, office visits and tasks in as `Promise.resolve([])`, so the calendar was
    // empty unless an Appointment row existed — while the work this company records lives in visit
    // plans and office visits. Restored on the owner's instruction, 2026-10-26.
    const { ctrl, db } = make(null);
    await ctrl.calendar('2026-09-01', '2026-09-30');
    expect(db.visitPlan.findMany).toHaveBeenCalled();
    expect(db.officeVisit.findMany).toHaveBeenCalled();
    expect(db.task.findMany).toHaveBeenCalled();
  });

  it('a failure is an error, not an empty calendar', async () => {
    // it used to `return []`, which is indistinguishable from "nothing happened this month" — the
    // exact complaint that started this change
    const { ctrl, db } = make(null);
    db.visitPlan.findMany.mockRejectedValue(new Error('db down'));
    await expect(ctrl.calendar('2026-09-01', '2026-09-30')).rejects.toThrow('db down');
  });

  it('the seller filter accepts the comma list the page actually sends', async () => {
    // the page sends `saleIds`; this route only ever read `saleId`, so picking sellers did nothing
    const start = new Date('2026-09-22T07:00:00Z');
    const { ctrl, db } = make(null);
    const row = (saleId: string | null) => ({
      ...GALLERY, apptDate: new Date('2026-09-22T00:00:00Z'), startTime: start, endTime: start,
      apptType: 'marina_office', meetingType: 'gallery', customerName: 'C', contactPerson: null,
      agency: null, sale: null, closer: null, saleId,
    });
    db.appointment.findMany.mockResolvedValue([row('u-keep'), row('u-drop')]);
    const out = await ctrl.calendar('2026-09-01', '2026-09-30', undefined, undefined, 'u-keep');
    expect(out).toHaveLength(1);
  });
});
