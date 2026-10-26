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
  const ctrl = new AppointmentController(db, { emitChange: jest.fn() } as never, { log: jest.fn() } as never, matrix as never);
  return { ctrl, db, matrix };
}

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
