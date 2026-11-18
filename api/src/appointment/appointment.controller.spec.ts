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
 */
describe('reading one appointment', () => {
  const whereOf = (db: any) => db.appointment.findFirst.mock.calls.at(-1)[0].where;

  it('asks the database for a row this person may see, not for the row and then permission', async () => {
    const { ctrl, db } = make(OLD);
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
    ]);
  });

  it('answers NOT FOUND, not FORBIDDEN, for an appointment outside that scope', async () => {
    // A 403 would confirm the id is real, which is the one fact an id-guesser is after. The filter
    // is in the WHERE, so "not yours" and "not there" are the same answer.
    const { ctrl } = make(null);
    await expect(ctrl.findOne('someone-elses-id', USER)).rejects.toThrow('Appointment not found');
  });

  it('adds no clause at all for a company-level caller', async () => {
    const { ctrl, db, visibility } = make(OLD);
    visibility.levelFor.mockResolvedValue('company');
    await ctrl.findOne('a1', USER);
    expect(whereOf(db).OR).toBeUndefined();
    // Control: the same call DOES add one at the default level, so this is about 'company' and not
    // about a handler that stopped filtering.
    const second = make(OLD);
    await second.ctrl.findOne('a1', USER);
    expect(whereOf(second.db).OR).toBeDefined();
  });

  it("widens to the closer's team, which is why the write rule could not be reused here", async () => {
    const { ctrl, db, visibility } = make(OLD);
    visibility.levelFor.mockResolvedValue('team');
    visibility.teamScope.mockResolvedValue(['u1', 'u2', 'u3']);
    await ctrl.findOne('a1', USER);
    expect(whereOf(db).OR).toContainEqual({ saleId: { in: ['u1', 'u2', 'u3'] } });
    // `@Patch(':id')` allows only createdById/saleId === the caller. A closer sees a teammate's
    // appointment on My Day, so that rule would have turned a visible row into a dead link.
  });

  it('a team lead with no team set falls back to their own, never to everyone', async () => {
    const { ctrl, db, visibility } = make(OLD);
    visibility.levelFor.mockResolvedValue('team');
    visibility.teamScope.mockResolvedValue(null); // configuration fault
    await ctrl.findOne('a1', USER);
    const or = whereOf(db).OR;
    expect(or).toBeDefined();
    expect(or).toContainEqual({ saleId: { in: ['u1'] } });
  });

  it('leaves gallery appointments open to every internal account', async () => {
    // They are a shared resource — anyone may receive the customer — and narrowing them would take
    // away a view people already have.
    const { ctrl, db } = make(GALLERY);
    await ctrl.findOne('g1', USER);
    expect(whereOf(db).OR[0]).toEqual({ meetingMode: { not: null } });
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
