import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ApprovalsController } from '../../src/approvals/approvals.controller';
import { ApprovalRequestService } from '../../src/approvals/approval-request.service';
import { MAX_TAGGED, canAttachToRequest, canSeeRequest, cleanTagged } from '../../src/approvals/approval-request.rules';
import { AttachmentsService } from '../../src/attachments/attachments.service';
import { NOTIFICATIONS } from '../../src/notification-gate/registry';

/**
 * Approval requests: files, and people tagged to be told (owner, 2026-11-18 - "add file
 * attachments, and the ability to tag other people so they get notified").
 *
 * Also two faults found on the way, both of which stopped a request reaching anybody:
 *  - the dialog read its approvers from `/users`, which is admin-only, so for everybody else the
 *    "Send to" list was empty and the request could not be sent;
 *  - the queue opened only for admin / super_admin / closer, while the dialog offers managers as
 *    approvers - a request sent to a manager waited in a queue the manager was shown as empty.
 */

type Row = Record<string, any>;
const REQ = { id: 'r1', title: 'Budget for the fair', requesterId: 'u-anna', approverId: 'u-boss', ccUserIds: ['u-cat'], status: 'pending' };

function controller(over: Row = {}) {
  const told: { channel: string; key: string; who: string; text: string }[] = [];
  const created: Row[] = [];
  const db: Row = {
    approvalRequest: {
      findMany: jest.fn(async () => [REQ]),
      findUnique: jest.fn(async () => REQ),
      create: jest.fn(async ({ data }: Row) => { created.push(data); return { id: 'r-new', ...data }; }),
      update: jest.fn(async ({ data }: Row) => ({ ...REQ, ...data })),
    },
    leaveRequest: { findMany: jest.fn(async () => [{ id: 'l1', createdAt: new Date(), employee: { name: 'Anna' } }]) },
    purchaseRequest: { findMany: jest.fn(async () => []) },
    documentRecord: { findMany: jest.fn(async () => []) },
    expenseReport: { findMany: jest.fn(async () => []) },
    agency: { findMany: jest.fn(async () => []) },
    user: {
      findMany: jest.fn(async ({ where }: Row) => {
        const all = [{ id: 'u-anna', name: 'Anna', isActive: true }, { id: 'u-boss', name: 'Boss', isActive: true },
          { id: 'u-cat', name: 'Cat', isActive: true }, { id: 'u-dan', name: 'Dan', isActive: true }, { id: 'u-gone', name: 'Gone', isActive: false }];
        return all.filter((u) => where.id.in.includes(u.id) && (where.isActive === undefined || u.isActive === where.isActive));
      }),
    },
    employee: { findFirst: jest.fn(async ({ where }: Row) => ({ id: `e-${where.userId}` })) },
    ...over,
  };
  const messaging = { notifyEmployeeFor: jest.fn(async (key: string, who: string, text: string) => { told.push({ channel: 'line', key, who, text }); }) };
  const notif = { createInAppFor: jest.fn(async (key: string, who: string, title: string) => { told.push({ channel: 'app', key, who, text: title }); }) };
  // create and decide live in the request's own service since 2026-11-30 (its Management task is a
  // second door to the same decision); the task side is stubbed here - approval-request-task.spec.ts
  const link = { openTaskFor: jest.fn(async () => null), onRequestDecided: jest.fn(async () => null), tasksOf: jest.fn(async () => new Map()) };
  const linked = { register: jest.fn() };
  const audit = { log: jest.fn(async () => null) };
  const requests = new ApprovalRequestService(db as never, messaging as never, notif as never, audit as never, link as never, linked as never);
  const ctl = new ApprovalsController(db as never, messaging as never, notif as never, {} as never, {} as never, {} as never, {} as never, {} as never, requests);
  return { ctl, db, told, created };
}
const as = (id: string, role: string) => ({ user: { id, role, activeRole: role } });

describe('who is on a request', () => {
  it('tagging drops blanks, repeats, the requester and the approver, and stops at the limit', () => {
    expect(cleanTagged([' u-cat ', 'u-cat', '', 'u-anna', 'u-boss', 7, 'u-dan'], { requesterId: 'u-anna', approverId: 'u-boss' }))
      .toEqual(['u-cat', 'u-dan']);
    expect(cleanTagged('u-cat', { requesterId: 'a', approverId: 'b' })).toEqual([]);
    const many = Array.from({ length: 30 }, (_, i) => `u${i}`);
    expect(cleanTagged(many, { requesterId: 'a', approverId: 'b' })).toHaveLength(MAX_TAGGED);
  });

  it('everybody on it reads it; only the requester and the approver add files', () => {
    for (const u of ['u-anna', 'u-boss', 'u-cat']) expect(canSeeRequest(u, REQ)).toBe(true);
    expect(canSeeRequest('u-zoe', REQ)).toBe(false);
    expect(canSeeRequest('', REQ)).toBe(false);
    expect(canAttachToRequest('u-anna', REQ)).toBe(true);
    expect(canAttachToRequest('u-boss', REQ)).toBe(true);
    expect(canAttachToRequest('u-cat', REQ)).toBe(false);
  });
});

describe('sending a request', () => {
  it('saves the tagged people who can sign in, and tells each of them on the app and LINE', async () => {
    const { ctl, created, told } = controller();
    await ctl.createRequest(as('u-anna', 'sales') as never, { title: 'Budget', approverId: 'u-boss', ccUserIds: ['u-cat', 'u-gone', 'u-boss', 'u-dan'] });
    expect(created[0].ccUserIds).toEqual(['u-cat', 'u-dan']);
    const tagged = told.filter((x) => x.key === 'approval_tagged');
    expect(tagged.filter((x) => x.channel === 'app').map((x) => x.who)).toEqual(['u-cat', 'u-dan']);
    expect(tagged.filter((x) => x.channel === 'line').map((x) => x.who)).toEqual(['e-u-cat', 'e-u-dan']);
    expect(tagged[0].text).toContain('Anna tagged you');
    // the approver is still told as before, under their own switch
    expect(told.some((x) => x.key === 'approval_requested' && x.who === 'u-boss')).toBe(true);
  });

  it('nobody tagged is nobody told', async () => {
    const { ctl, told, created } = controller();
    await ctl.createRequest(as('u-anna', 'sales') as never, { title: 'Budget', approverId: 'u-boss' });
    expect(created[0].ccUserIds).toEqual([]);
    expect(told.filter((x) => x.key === 'approval_tagged')).toEqual([]);
  });

  it('a request with no title or approver is refused as a 400, not a 200 carrying an error', async () => {
    const { ctl } = controller();
    await expect(ctl.createRequest(as('u-anna', 'sales') as never, { title: ' ', approverId: 'u-boss' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('deciding a request', () => {
  it('the requester and everybody tagged hear the outcome', async () => {
    const { ctl, told } = controller();
    await ctl.doAction(as('u-boss', 'manager') as never, 'request', 'r1', { action: 'reject', note: 'Too much' });
    const heard = told.filter((x) => x.key === 'approval_request_decided' && x.channel === 'app');
    expect(heard.map((x) => x.who)).toEqual(['u-anna', 'u-cat']);
    expect(heard[0].text).toBe('Rejected: Budget for the fair');
  });

  it('nobody but the approver decides it, and then nobody is told anything', async () => {
    const { ctl, told, db } = controller();
    // a 403 since 2026-11-30 - it used to be a 200 carrying { error }, which the page read as success
    await expect(ctl.doAction(as('u-cat', 'admin') as never, 'request', 'r1', { action: 'approve' }))
      .rejects.toThrow('Not your request to approve');
    expect(db.approvalRequest.update).not.toHaveBeenCalled();
    expect(told).toEqual([]);
  });
});

describe('the queue', () => {
  it('a MANAGER sees the requests addressed to them', async () => {
    const { ctl } = controller();
    const all = await ctl.queue(as('u-boss', 'manager') as never) as Row;
    // and leave, which a manager approves since 2026-12-01 (owner: "a manager or higher")
    expect(all.items.map((i: Row) => i._module)).toEqual(['leave', 'request']);
    const only = await ctl.queue(as('u-boss', 'manager') as never, 'request') as Row;
    expect(only.items).toHaveLength(1);
    // with who wrote it as a LOGIN id, and the people tagged
    expect(only.items[0].createdBy).toEqual({ id: 'u-anna', name: 'Anna' });
    expect(only.items[0].tagged).toEqual([{ id: 'u-cat', name: 'Cat' }]);
  });

  it('a closer is shown no leave any more - leave is for a manager or higher (owner, 2026-12-01)', async () => {
    const { ctl, db } = controller();
    expect(await ctl.queue(as('u-cara', 'closer') as never, 'leave')).toEqual({ items: [], total: 0 });
    await ctl.queue(as('u-cara', 'closer') as never);
    expect(db.leaveRequest.findMany).not.toHaveBeenCalled();
  });

  it('an admin still gets every module', async () => {
    const { ctl } = controller();
    const all = await ctl.queue(as('u-boss', 'admin') as never) as Row;
    expect(all.items.map((i: Row) => i._module).sort()).toEqual(['leave', 'request']);
  });
});

describe('"Sent & tagged"', () => {
  it('lists requests I wrote and requests I was tagged on, saying which', async () => {
    const { ctl, db } = controller();
    const rows = await ctl.myRequests(as('u-cat', 'sales') as never) as Row[];
    expect(db.approvalRequest.findMany.mock.calls[0][0].where).toEqual({ OR: [{ requesterId: 'u-cat' }, { ccUserIds: { has: 'u-cat' } }] });
    expect(rows[0]).toMatchObject({ mine: 'tagged', requesterName: 'Anna', approverName: 'Boss', tagged: [{ id: 'u-cat', name: 'Cat' }] });
  });

  it('the notifications link to it', () => {
    const src = readFileSync(join(__dirname, '../../src/approvals/approval-request.service.ts'), 'utf8');
    expect(src).toContain("const link = '/approvals?view=mine';");
    const page = readFileSync(join(__dirname, '../../../web/src/pages/ApprovalCenterPage.tsx'), 'utf8');
    expect(page).toContain("usePageState('approvals.tab', () => (params.get('view') === 'mine' ? MINE_TAB : 0))");
  });

  it('each notification has its own switch', () => {
    const keys = NOTIFICATIONS.map((n: { key: string }) => n.key);
    expect(keys).toEqual(expect.arrayContaining(['approval_tagged', 'approval_request_decided']));
  });
});

describe('files on a request', () => {
  const svc = (request: Row | null) => {
    const s = new AttachmentsService({ approvalRequest: { findUnique: jest.fn(async () => request) } } as never, {} as never);
    return (actor: Row, mode: 'read' | 'write') => (s as any).assertRecordAccess(actor, 'approval_request', 'r1', mode);
  };

  it('the people on it read them; the requester and approver add them', async () => {
    const check = svc(REQ);
    await expect(check({ userId: 'u-cat', role: 'sales' }, 'read')).resolves.toBeUndefined();
    await expect(check({ userId: 'u-cat', role: 'sales' }, 'write')).rejects.toThrow('Only the requester or the approver can add files');
    await expect(check({ userId: 'u-anna', role: 'sales' }, 'write')).resolves.toBeUndefined();
    await expect(check({ userId: 'u-boss', role: 'manager' }, 'write')).resolves.toBeUndefined();
  });

  it('an administrator who is not on it does not see them', async () => {
    await expect(svc(REQ)({ userId: 'u-admin', role: 'admin' }, 'read')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc(REQ)({ userId: 'u-x', role: 'closer' }, 'read')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('nobody removes somebody else\'s file - not even the approver', async () => {
    const row = { id: 'f1', entity: 'approval_request', entityId: 'r1', uploadedById: 'u-anna' };
    const del = jest.fn();
    const s = new AttachmentsService({
      approvalRequest: { findUnique: jest.fn(async () => REQ) },
      attachment: { findUnique: jest.fn(async () => row), delete: del },
    } as never, {} as never);
    await expect(s.remove({ userId: 'u-boss', role: 'manager' }, 'f1')).rejects.toThrow('You can only remove a file you attached yourself');
    await expect(s.remove({ userId: 'u-anna', role: 'sales' }, 'f1')).resolves.toEqual({ ok: true });
    expect(del).toHaveBeenCalledTimes(1);
  });
});

describe('files on a leave request', () => {
  const check = (actor: Row) => {
    const s = new AttachmentsService({ leaveRequest: { findUnique: jest.fn(async () => ({ employeeId: 'e-anna' })) } } as never, {} as never);
    return (s as any).assertRecordAccess(actor, 'leave_request', 'l1', 'write');
  };

  it('the person on leave, by their STAFF id, and the managers who see the team\'s leave', async () => {
    await expect(check({ userId: 'u-anna', role: 'sales', employeeId: 'e-anna' })).resolves.toBeUndefined();
    await expect(check({ userId: 'u-boss', role: 'manager' })).resolves.toBeUndefined();
    await expect(check({ userId: 'u-x', role: 'closer' })).resolves.toBeUndefined();
  });

  it('nobody else - and a login id that happens to equal the staff id does not count', async () => {
    await expect(check({ userId: 'u-bob', role: 'sales', employeeId: 'e-bob' })).rejects.toThrow('This leave request is not yours');
    await expect(check({ userId: 'e-anna', role: 'sales', employeeId: null })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('the Submit Leave dialog sends its files to the leave it just made', () => {
    const page = readFileSync(join(__dirname, '../../../web/src/pages/LeavePage.tsx'), 'utf8');
    expect(page).toContain("if (leaveFiles.length && made.data?.id) await uploadPending('leave_request', made.data.id, leaveFiles);");
    expect(page).toContain('<PendingAttachments files={leaveFiles} onChange={setLeaveFiles}');
  });

  it('and the approver sees them before deciding', () => {
    const page = readFileSync(join(__dirname, '../../../web/src/pages/ApprovalCenterPage.tsx'), 'utf8');
    expect(page).toContain('<Attachments entity="leave_request" id={actionItem.id} dense readOnly');
  });
});

describe('the New Approval Request dialog', () => {
  const page = readFileSync(join(__dirname, '../../../web/src/pages/ApprovalCenterPage.tsx'), 'utf8');

  it('reads its people from the picker route anybody may call, not the admin-only list', () => {
    expect(page).toContain("api.get<Person[]>('/users/options?role=manager,super_admin,admin,closer')");
    expect(page).not.toMatch(/api\.get\('\/users'\)/);
  });

  it('sends the tagged people, then the files to the request it made', () => {
    expect(page).toContain("api.post<{ id: string }>('/approvals/requests', { ...f, ccUserIds: tagged.map((p) => p.id) })");
    expect(page).toContain("await uploadPending('approval_request', made.data.id, files)");
  });
});
