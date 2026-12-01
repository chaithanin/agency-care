import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ExpensesService } from './expenses.service';
import { decisionError, editError, expenseEvent, isExpenseManager, parseAmount } from './expenses.rules';

// Expenses (owner, 2026-10-02): the receipt could never be attached, and approving one told nobody.

const MGR = { userId: 'u-mgr', role: 'manager', employeeId: 'e-mgr' };
const SALES = { userId: 'u-anna', role: 'sales', employeeId: 'e-anna' };

const PENDING = {
  id: 'x1', employeeId: 'e-anna', status: 'pending', amount: 1200, category: 'fuel',
  description: 'Petrol', note: null, receiptUrl: null, createdAt: new Date(), updatedAt: new Date(),
};

// Logins and staff records, for the rank rule (owner, 2026-12-01): the claimant's login and roles are
// read through Employee.userId, and a claim goes to the top tier when nobody is named.
const USERS = [
  { id: 'u-mgr', name: 'Mgr', role: 'manager', isActive: true, additionalRoles: [] },
  { id: 'u-boss', name: 'Ops Boss', role: 'admin', isActive: true, additionalRoles: [] },
  { id: 'u-anna', name: 'Anna', role: 'sales', isActive: true, additionalRoles: [] },
];
const EMPLOYEES = [{ id: 'e-anna', userId: 'u-anna' }, { id: 'e-mgr', userId: 'u-mgr' }];
const inList = (v: any, x: unknown) => !v?.in || v.in.includes(x);

function db(over: Record<string, unknown> = {}) {
  return {
    user: { findMany: jest.fn(async ({ where }: any) => USERS.filter((u) => inList(where.id, u.id) && inList(where.role, u.role))) },
    employee: { findMany: jest.fn(async ({ where }: any) => EMPLOYEES.filter((e) => inList(where.id, e.id))) },
    expenseReport: {
      findUnique: jest.fn().mockResolvedValue(PENDING),
      create: jest.fn(({ data }: any) => Promise.resolve({ ...PENDING, ...data, id: 'new', employee: { name: 'Anna' } })),
      update: jest.fn(({ data }: any) => Promise.resolve({ ...PENDING, ...data, employee: { name: 'Anna' } })),
    },
    ...over,
  } as any;
}
const outbox = () => ({
  emit: jest.fn().mockResolvedValue(1),
  managerUserIds: jest.fn().mockResolvedValue(['u-mgr', 'u-boss']),
  userIdsForEmployees: jest.fn().mockResolvedValue(['u-anna']),
}) as any;

describe('the rules', () => {
  it('an amount is money: never negative, two decimals', () => {
    expect(parseAmount('1200.456').value).toBe(1200.46);
    expect(parseAmount(0).value).toBe(0);
    expect(parseAmount('-5').error).toBe('Amount cannot be negative');
    expect(parseAmount('abc').error).toBe('Amount must be a number');
    expect(parseAmount('').error).toBe('Amount is required');
  });

  it('only a manager decides', () => {
    expect(isExpenseManager('manager')).toBe(true);
    expect(isExpenseManager('closer')).toBe(true);
    expect(isExpenseManager('sales')).toBe(false);
    expect(decisionError('sales', 'pending', 'approve')).toMatch(/manager/);
    expect(decisionError('manager', 'pending', 'approve')).toBeNull();
  });

  it('a decision already made is not overwritten', () => {
    expect(decisionError('manager', 'approved', 'reject')).toBe('This expense was already approved');
    expect(decisionError('manager', 'rejected', 'approve')).toBe('This expense was already rejected');
  });

  it('you change your own, and only while it is pending', () => {
    expect(editError('sales', 'e-anna', 'e-anna', 'pending')).toBeNull();
    expect(editError('sales', 'e-anna', 'e-bob', 'pending')).toMatch(/your own/);
    expect(editError('manager', 'e-anna', 'e-mgr', 'pending')).toBeNull();      // a manager may
    expect(editError('manager', 'e-anna', 'e-mgr', 'approved')).toMatch(/already approved/);
  });

  it('each decision names its notification', () => {
    expect(expenseEvent('approve')).toBe('expense_approved');
    expect(expenseEvent('reject')).toBe('expense_rejected');
  });
});

describe('raising an expense', () => {
  it('tells the people who can approve it', async () => {
    const o = outbox();
    await new ExpensesService(db(), o).create(SALES, { date: '2026-10-01', category: 'fuel', amount: '1200' });
    expect(o.emit).toHaveBeenCalledTimes(1);
    const [event, to, msg] = o.emit.mock.calls[0];
    expect(event).toBe('expense_submitted');
    expect(to).toEqual(['u-mgr', 'u-boss']);
    expect(msg.link).toBe('/approvals');
  });

  it('the person raising it is never notified about their own', async () => {
    const o = outbox();
    await new ExpensesService(db(), o).create(MGR, { date: '2026-10-01', amount: '50' });
    expect(o.emit.mock.calls[0][1]).toEqual(['u-boss']); // u-mgr is the actor
  });

  it('status and approver cannot be set when raising one', async () => {
    const d = db();
    // FR25 gave create a status of its own (draft or pending), so "undefined" is no longer the
    // check. What matters is unchanged: the status comes from the SERVICE, never from the caller.
    await new ExpensesService(d, outbox()).create(SALES, {
      amount: '10', date: '2026-10-01', status: 'approved', approvedById: 'u-anna',
    } as never);
    const data = d.expenseReport.create.mock.calls[0][0].data;
    expect(data.status).toBe('pending');
    expect(data.approvedById).toBeUndefined();
    expect(data.approvedAt).toBeUndefined();
    expect(data.employeeId).toBe('e-anna'); // their own, not whatever was sent
  });

  it('a salesperson cannot file an expense against someone else', async () => {
    const d = db();
    await new ExpensesService(d, outbox()).create(SALES, { employeeId: 'e-bob', amount: '10' } as never);
    expect(d.expenseReport.create.mock.calls[0][0].data.employeeId).toBe('e-anna');
  });

  it('a bad amount is refused before anything is written', async () => {
    const d = db();
    await expect(new ExpensesService(d, outbox()).create(SALES, { amount: '-1' })).rejects.toBeInstanceOf(BadRequestException);
    expect(d.expenseReport.create).not.toHaveBeenCalled();
  });
});

describe('deciding', () => {
  it('approving tells the person who raised it', async () => {
    const o = outbox();
    await new ExpensesService(db(), o).decide(MGR, 'x1', 'approve');
    const [event, to, msg] = o.emit.mock.calls[0];
    expect(event).toBe('expense_approved');
    expect(to).toEqual(['u-anna']);
    expect(msg.title).toContain('approved');
  });

  it('rejecting must say why, and the reason reaches them', async () => {
    const d = db(), o = outbox();
    await expect(new ExpensesService(d, o).decide(MGR, 'x1', 'reject')).rejects.toBeInstanceOf(BadRequestException);
    expect(d.expenseReport.update).not.toHaveBeenCalled();

    await new ExpensesService(d, o).decide(MGR, 'x1', 'reject', 'No receipt');
    expect(d.expenseReport.update.mock.calls[0][0].data.note).toBe('No receipt');
    expect(o.emit.mock.calls[0][2].body).toContain('No receipt');
  });

  it('a salesperson cannot approve', async () => {
    const d = db();
    await expect(new ExpensesService(d, outbox()).decide(SALES, 'x1', 'approve')).rejects.toBeInstanceOf(ForbiddenException);
    expect(d.expenseReport.update).not.toHaveBeenCalled();
  });

  it('a second approver cannot overwrite the first decision', async () => {
    const d = db({ expenseReport: { ...db().expenseReport, findUnique: jest.fn().mockResolvedValue({ ...PENDING, status: 'approved' }) } });
    await expect(new ExpensesService(d, outbox()).decide(MGR, 'x1', 'reject', 'late')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('a failed notification never loses the decision', async () => {
    const o = outbox();
    o.emit.mockRejectedValue(new Error('LINE is down'));
    await expect(new ExpensesService(db(), o).decide(MGR, 'x1', 'approve')).resolves.toMatchObject({ status: 'approved' });
  });
});

describe('the receipt', () => {
  it('is attached to a pending expense by its owner', async () => {
    const d = db();
    await new ExpensesService(d, outbox()).attachReceipt(SALES, 'x1', 'private/expense-receipts/a.jpg');
    expect(d.expenseReport.update.mock.calls[0][0].data).toEqual({ receiptUrl: 'private/expense-receipts/a.jpg' });
  });

  it('cannot be attached to someone else’s, or after a decision', async () => {
    await expect(new ExpensesService(db(), outbox()).attachReceipt({ ...SALES, employeeId: 'e-bob' }, 'x1', 'p'))
      .rejects.toBeInstanceOf(ForbiddenException);
    const decided = db({ expenseReport: { ...db().expenseReport, findUnique: jest.fn().mockResolvedValue({ ...PENDING, status: 'approved' }) } });
    await expect(new ExpensesService(decided, outbox()).attachReceipt(SALES, 'x1', 'p')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('is read back only by its owner or a manager', async () => {
    const d = db({ expenseReport: { findUnique: jest.fn().mockResolvedValue({ receiptUrl: 'p/a.jpg', employeeId: 'e-anna' }) } });
    await expect(new ExpensesService(d, outbox()).receiptPathOf(SALES, 'x1')).resolves.toBe('p/a.jpg');
    await expect(new ExpensesService(d, outbox()).receiptPathOf(MGR, 'x1')).resolves.toBe('p/a.jpg');
    await expect(new ExpensesService(d, outbox()).receiptPathOf({ ...SALES, employeeId: 'e-bob' }, 'x1'))
      .rejects.toBeInstanceOf(ForbiddenException);
  });
});
