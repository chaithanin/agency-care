import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { PaymentsScheduler } from './payments.scheduler';

const MANAGER = { id: 'u1', role: 'manager', activeRole: 'manager' } as never;
const SALES = { id: 'u2', role: 'sales', activeRole: 'sales' } as never;
const D = (s: string) => new Date(`${s}T00:00:00.000Z`);

function prismaMock(over: Record<string, any> = {}) {
  const base: any = {
    booking: { findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    project: { findMany: jest.fn().mockResolvedValue([]) },
    employee: { findFirst: jest.fn() },
    task: { create: jest.fn() },
    paymentPlanMaster: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), update: jest.fn() },
    paymentPlanMasterItem: { deleteMany: jest.fn(), create: jest.fn() },
    dealPaymentPlanSnapshot: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
    dealPaymentSchedule: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    dealPaymentTransaction: { create: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(), aggregate: jest.fn() },
    dealPaymentReminder: { create: jest.fn(), update: jest.fn().mockResolvedValue({}) },
  };
  base.$transaction = jest.fn((fn: any) => fn(base));
  return Object.assign(base, over);
}

const audit = { log: jest.fn() } as never;
const realtime = { emitChange: jest.fn() } as never;

describe('recording a payment', () => {
  const deal = { id: 'd1', bookingNo: 'SD-1', dealName: null, customerName: 'A', projectId: 'p1', projectName: 'P', sellingPrice: 3500000, discount: 0, contractDate: D('2026-09-18'), bookingDate: null, status: 'contract', saleId: 'u9', closerId: null };
  const row = {
    id: 'r1', bookingId: 'd1', seq: 3, label: 'Down Payment', kind: 'down_payment',
    dueDate: D('2026-09-30'), amount: 500000, note: null, cancelledAt: null,
    transactions: [{ kind: 'payment', amount: 300000 }],
  };

  it('refuses more than the amount due — on the server, whatever the browser sent', async () => {
    const db = prismaMock();
    db.booking.findFirst.mockResolvedValue(deal);
    db.dealPaymentSchedule.findUnique.mockResolvedValue(row);
    const svc = new PaymentsService(db, audit, realtime);

    await expect(svc.record(MANAGER, 'd1', { scheduleId: 'r1', amount: 200001, paidAt: '2026-09-18' }))
      .rejects.toThrow(BadRequestException);
    expect(db.dealPaymentTransaction.create).not.toHaveBeenCalled();
  });

  it('saves the payment that settles the row, and never writes a total', async () => {
    const db = prismaMock();
    db.booking.findFirst.mockResolvedValue(deal);
    db.dealPaymentSchedule.findUnique.mockResolvedValue(row);
    db.dealPaymentTransaction.create.mockResolvedValue({ id: 't1' });
    const svc = new PaymentsService(db, audit, realtime);

    await svc.record(MANAGER, 'd1', { scheduleId: 'r1', amount: 200000, paidAt: '2026-09-18', method: 'Bank Transfer' });

    expect(db.dealPaymentTransaction.create).toHaveBeenCalledTimes(1);
    expect(db.dealPaymentTransaction.create.mock.calls[0][0].data).toMatchObject({ kind: 'payment', amount: 200000 });
    // the schedule row itself is never updated — the paid amount is the sum of the transactions
    expect(db.dealPaymentSchedule.update).not.toHaveBeenCalled();
  });

  it('refuses a payment item that belongs to another deal', async () => {
    const db = prismaMock();
    db.booking.findFirst.mockResolvedValue(deal);
    db.dealPaymentSchedule.findUnique.mockResolvedValue({ ...row, bookingId: 'other' });
    const svc = new PaymentsService(db, audit, realtime);
    await expect(svc.record(MANAGER, 'd1', { scheduleId: 'r1', amount: 1, paidAt: '2026-09-18' })).rejects.toThrow();
  });

  it('is not something a salesperson can do', async () => {
    const svc = new PaymentsService(prismaMock(), audit, realtime);
    await expect(svc.record(SALES, 'd1', { scheduleId: 'r1', amount: 1 })).rejects.toThrow(ForbiddenException);
  });
});

describe('the master plan and a live deal are separate things', () => {
  it('editing a master never touches a deal schedule', async () => {
    const db = prismaMock();
    db.paymentPlanMaster.findUnique.mockResolvedValue({ id: 'm1', name: 'Plan A', items: [] });
    const svc = new PaymentsService(db, audit, realtime);

    await svc.updateMaster(MANAGER, 'm1', {
      name: 'Plan A (2027)',
      items: [{ seq: 1, label: 'Booking', amountType: 'fixed', amount: 99999 }],
    });

    expect(db.dealPaymentSchedule.create).not.toHaveBeenCalled();
    expect(db.dealPaymentSchedule.update).not.toHaveBeenCalled();
    expect(db.dealPaymentPlanSnapshot.create).not.toHaveBeenCalled();
  });

  it('refuses a second plan on a deal that already has one', async () => {
    const db = prismaMock();
    db.booking.findFirst.mockResolvedValue({ id: 'd1', bookingNo: 'SD-1', sellingPrice: 100, discount: 0, contractDate: null, bookingDate: null });
    db.dealPaymentPlanSnapshot.findUnique.mockResolvedValue({ id: 's1', planName: 'Plan A' });
    const svc = new PaymentsService(db, audit, realtime);

    await expect(svc.attachPlan(MANAGER, 'd1', { planId: 'm2' })).rejects.toThrow(/already follows "Plan A"/);
  });
});

describe('cancelling and reversing', () => {
  it('will not cancel a row with money on it', async () => {
    const db = prismaMock();
    db.dealPaymentSchedule.findUnique.mockResolvedValue({
      id: 'r1', bookingId: 'd1', amount: 50000, cancelledAt: null,
      transactions: [{ kind: 'payment', amount: 50000 }],
    });
    const svc = new PaymentsService(db, audit, realtime);
    await expect(svc.cancelRow(MANAGER, 'r1', 'customer changed unit')).rejects.toThrow(/Reverse the payment first/);
  });

  it('reverses by inserting a row, never by editing or deleting the original', async () => {
    const db = prismaMock();
    db.dealPaymentTransaction.findUnique.mockResolvedValue({ id: 't1', kind: 'payment', amount: 50000, scheduleId: 'r1', bookingId: 'd1', method: 'Cash', referenceNo: null });
    db.dealPaymentTransaction.aggregate.mockResolvedValue({ _sum: { amount: null } });
    db.dealPaymentTransaction.create.mockResolvedValue({ id: 't2' });
    db.booking.findFirst.mockResolvedValue({ id: 'd1', bookingNo: 'SD-1', sellingPrice: 0, discount: 0 });
    const svc = new PaymentsService(db, audit, realtime);

    await svc.reverse(MANAGER, 't1', { reason: 'slip belonged to another customer' });

    expect(db.dealPaymentTransaction.create.mock.calls[0][0].data).toMatchObject({ kind: 'reversal', amount: 50000, reversalOfId: 't1' });
  });

  it('refuses a reversal without a reason', async () => {
    const db = prismaMock();
    db.dealPaymentTransaction.findUnique.mockResolvedValue({ id: 't1', kind: 'payment', amount: 100 });
    const svc = new PaymentsService(db, audit, realtime);
    await expect(svc.reverse(MANAGER, 't1', {})).rejects.toThrow(/reason/);
  });
});

describe('reminders', () => {
  const row = {
    id: 'r1', bookingId: 'd1', label: 'Down Payment', amount: 500000,
    dueDate: D('2026-09-30'), cancelledAt: null, transactions: [],
  };
  const payments = { rowsForReminders: jest.fn().mockResolvedValue([row]) } as never;
  const notify = { createInApp: jest.fn().mockResolvedValue(undefined) } as never;

  it('raises the task only after the database hands it the reminder row', async () => {
    const db = prismaMock();
    db.employee.findFirst.mockResolvedValue({ id: 'e1', userId: 'u9' });
    db.booking.findUnique.mockResolvedValue({ saleId: 'u9', closerId: null, createdById: null, bookingNo: 'SD-1', customerName: 'A', dealName: null });
    db.dealPaymentReminder.create.mockResolvedValue({ id: 'rem1' });
    db.task.create.mockResolvedValue({ id: 'task1', title: 't', dueDate: row.dueDate, createdAt: new Date() });

    const out = await new PaymentsScheduler(db, payments, notify).run(D('2026-09-23'));

    expect(out.created).toBe(1);
    expect(db.dealPaymentReminder.create.mock.calls[0][0].data).toMatchObject({ kind: 't7' });
    expect(db.task.create).toHaveBeenCalledTimes(1);
  });

  it('writes nothing a second time when the unique key refuses the row', async () => {
    const db = prismaMock();
    db.employee.findFirst.mockResolvedValue({ id: 'e1', userId: 'u9' });
    db.booking.findUnique.mockResolvedValue({ saleId: 'u9', closerId: null, createdById: null });
    db.dealPaymentReminder.create.mockRejectedValue(new Error('duplicate key value violates unique constraint'));

    const out = await new PaymentsScheduler(db, payments, notify).run(D('2026-09-23'));

    expect(out.created).toBe(0);
    expect(db.task.create).not.toHaveBeenCalled();
  });

  it('raises nothing on a day that is not one of the four', async () => {
    const db = prismaMock();
    const out = await new PaymentsScheduler(db, payments, notify).run(D('2026-09-24'));
    expect(out.created).toBe(0);
    expect(db.dealPaymentReminder.create).not.toHaveBeenCalled();
  });
});
