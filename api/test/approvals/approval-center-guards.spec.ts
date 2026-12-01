import 'reflect-metadata';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ApprovalsController, decides } from '../../src/approvals/approvals.controller';
import { LEAVE_APPROVER_ROLES } from '../../src/leave/leave-approval.rules';
import { DOC_APPROVER_ROLES } from '../../src/docs/docs-approval.rules';
import { PR_APPROVER_ROLES } from '../../src/pr/pr-workflow';
import { LeaveController } from '../../src/leave/leave.controller';
import { ROLES_KEY } from '../../src/auth/guards';

/**
 * The Approval Center's approve / reject for leave, PR and document (owner, 2026-11-28: "use each
 * page's own rule").
 *
 * `PATCH /approvals/:module/:id/action` checked no role for these three - the queue hid them, the
 * endpoint did not, so any signed-in account could approve somebody's leave - and it decided with a
 * bare update that skipped each module's own checks, record and notifications.
 */

type Row = Record<string, any>;
const as = (id: string, role: string, extra: Row = {}) => ({ user: { id, role, activeRole: role, ...extra } });

function controller() {
  const db: Row = {
    leaveRequest: { findMany: jest.fn(async () => [{ id: 'l1', createdAt: new Date(), employee: { name: 'Anna' } }]), update: jest.fn() },
    purchaseRequest: { findMany: jest.fn(async () => [{ id: 'p1', title: 'Chairs', createdAt: new Date() }]), update: jest.fn() },
    documentRecord: { findMany: jest.fn(async () => [{ id: 'd1', docType: 'sva', createdAt: new Date() }]), update: jest.fn() },
    expenseReport: { findMany: jest.fn(async () => []) },
    agency: { findMany: jest.fn(async () => []) },
    approvalRequest: { findMany: jest.fn(async () => []) },
    user: { findMany: jest.fn(async () => []) },
  };
  const leave = { approve: jest.fn(async () => ({ ok: 'leave-approved' })), reject: jest.fn(async () => ({ ok: 'leave-rejected' })) };
  const prs = { changeStatus: jest.fn(async () => ({ ok: 'pr' })) };
  const docs = { changeStatus: jest.fn(async () => ({ ok: 'doc' })) };
  const ctl = new ApprovalsController(db as never, {} as never, {} as never, {} as never, {} as never, leave as never, prs as never, docs as never);
  return { ctl, db, leave, prs, docs };
}

describe('each module keeps its own rule in the Approval Center', () => {
  it('the lists are the modules’ own', () => {
    // leave: a manager or higher (owner, 2026-12-01) - a closer no longer
    expect([...LEAVE_APPROVER_ROLES]).toEqual(['manager', 'admin', 'super_admin']);
    expect([...DOC_APPROVER_ROLES]).toEqual(['admin', 'super_admin']);
    expect([...PR_APPROVER_ROLES]).toEqual(['manager', 'super_admin', 'admin', 'closer']);
    // no @Roles on the Leave routes: the rule is applied in LeaveService, the call every door makes
    // (test/leave/leave-approver-rank.spec.ts)
    const proto = LeaveController.prototype as Row;
    expect(Reflect.getMetadata(ROLES_KEY, proto.approve)).toBeUndefined();
    expect(Reflect.getMetadata(ROLES_KEY, proto.reject)).toBeUndefined();
  });

  it('who decides what', () => {
    const u = (role: string, extra: Row = {}) => as('u', role, extra).user;
    // leave: manager, admin, super_admin - by any role held; not a closer (owner, 2026-12-01)
    expect(['manager', 'admin', 'super_admin'].map((r) => decides(u(r), 'leave'))).toEqual([true, true, true]);
    expect(decides(u('sales', { additionalRoles: ['manager'] }), 'leave')).toBe(true);
    expect(decides(u('closer'), 'leave')).toBe(false);
    expect(decides(u('sales'), 'leave')).toBe(false);
    // PR: also a manager, and a role held as an additional one
    expect(decides(u('manager'), 'pr')).toBe(true);
    expect(decides(u('sales', { additionalRoles: ['manager'] }), 'pr')).toBe(true);
    expect(decides(u('sales'), 'pr')).toBe(false);
    // document: administrators only - a closer no longer approves documents here
    expect(decides(u('admin'), 'document')).toBe(true);
    expect(decides(u('closer'), 'document')).toBe(false);
    expect(decides(u('admin', { activeRole: 'sales' }), 'document')).toBe(true); // the more privileged role counts
    expect(decides(u('admin'), 'nonsense')).toBe(false);
  });
});

describe('the action is refused to somebody who may not decide', () => {
  for (const [module, role] of [['leave', 'sales'], ['leave', 'closer'], ['pr', 'sales'], ['document', 'closer'], ['document', 'sales']] as const) {
    it(`${role} on ${module}`, async () => {
      const { ctl, db, leave, prs, docs } = controller();
      await expect(ctl.doAction(as('u', role) as never, module, 'x1', { action: 'approve' })).rejects.toBeInstanceOf(ForbiddenException);
      for (const t of ['leaveRequest', 'purchaseRequest', 'documentRecord']) expect(db[t].update).not.toHaveBeenCalled();
      expect(leave.approve).not.toHaveBeenCalled();
      expect(prs.changeStatus).not.toHaveBeenCalled();
      expect(docs.changeStatus).not.toHaveBeenCalled();
    });
  }

  it('and an action that is neither approve nor reject', async () => {
    const { ctl } = controller();
    await expect(ctl.doAction(as('u', 'admin') as never, 'leave', 'l1', { action: 'maybe' as never })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('a decision goes through the module’s own service, never a bare update', () => {
  it('leave - with the person, so the leave rule can grade whose leave it is', async () => {
    const { ctl, db, leave } = controller();
    const max = as('u-max', 'manager');
    await ctl.doAction(max as never, 'leave', 'l1', { action: 'approve' });
    expect(leave.approve).toHaveBeenCalledWith('l1', max.user);
    await ctl.doAction(max as never, 'leave', 'l1', { action: 'reject', note: 'Short-staffed' });
    expect(leave.reject).toHaveBeenCalledWith('l1', max.user, 'Short-staffed');
    expect(db.leaveRequest.update).not.toHaveBeenCalled();
  });

  it('PR - with every role held, so a manager-by-additional-role is not refused', async () => {
    const { ctl, db, prs } = controller();
    const who = as('u-m', 'sales', { additionalRoles: ['manager'] });
    await ctl.doAction(who as never, 'pr', 'p1', { action: 'reject', note: 'Over budget' });
    expect(prs.changeStatus).toHaveBeenCalledWith('p1', 'u-m', 'sales', 'rejected', 'Over budget', who.user);
    await ctl.doAction(as('u-a', 'admin') as never, 'pr', 'p1', { action: 'approve' });
    expect(prs.changeStatus.mock.calls[1].slice(0, 4)).toEqual(['p1', 'u-a', 'admin', 'approved']);
    expect(db.purchaseRequest.update).not.toHaveBeenCalled();
  });

  it('document - approve, and reject cancels as it always did', async () => {
    const { ctl, db, docs } = controller();
    await ctl.doAction(as('u-a', 'admin') as never, 'document', 'd1', { action: 'approve', note: 'ok' });
    expect(docs.changeStatus).toHaveBeenCalledWith('d1', 'u-a', 'admin', 'approved', 'ok');
    await ctl.doAction(as('u-a', 'admin') as never, 'document', 'd1', { action: 'reject', note: 'Wrong unit' });
    expect(docs.changeStatus).toHaveBeenLastCalledWith('d1', 'u-a', 'admin', 'cancelled', 'Wrong unit');
    expect(db.documentRecord.update).not.toHaveBeenCalled();
  });
});

describe('the queue shows an item only to somebody who may decide it', () => {
  const modules = async (role: string, extra: Row = {}) => {
    const { ctl } = controller();
    const q = await ctl.queue(as('u', role, extra) as never);
    return [...new Set(q.items.map((i: any) => i._module))].sort();
  };

  it('admin sees all three; a closer only PRs; a manager leave and PRs; sales none', async () => {
    expect(await modules('admin')).toEqual(['document', 'leave', 'pr']);
    expect(await modules('closer')).toEqual(['pr']);
    expect(await modules('manager')).toEqual(['leave', 'pr']);
    expect(await modules('sales')).toEqual([]);
  });

  it('asking for one module you may not decide returns nothing', async () => {
    const { ctl, db } = controller();
    expect(await ctl.queue(as('u', 'closer') as never, 'document')).toEqual({ items: [], total: 0 });
    expect(db.documentRecord.findMany).not.toHaveBeenCalled();
  });
});
