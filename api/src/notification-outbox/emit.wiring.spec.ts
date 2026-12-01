/**
 * QA for module 8 wiring: the real module services, with the database and the outbox
 * mocked, raise the right event for the right people — and never let a notification
 * failure break the business action.
 */
import { PrService } from '../pr/pr.service';
import { InventoryService } from '../inventory/inventory.service';
import { MessageService } from '../promotion-message/message.service';
import { ConstructionReminders } from '../construction/construction.reminders';
import { TrainingTestService } from '../training-test/training-test.service';

const outboxMock = () => ({
  emit: jest.fn().mockResolvedValue(1),
  managerUserIds: jest.fn().mockResolvedValue(['mgr1', 'mgr2', 'actor']),
  userIdsForEmployees: jest.fn(async (ids: (string | null)[]) => ids.filter(Boolean).map((id) => `user-of-${id}`)),
});

const events = (outbox: ReturnType<typeof outboxMock>) => outbox.emit.mock.calls.map((c) => [c[0], c[1]]);

describe('PR status changes', () => {
  const basePr = {
    id: 'pr1', prNumber: 'PR-2026-00001', title: 'Brochures', status: 'draft', createdById: 'creator',
    responsibleId: 'emp1', approverId: 'approver', updatedAt: new Date('2026-09-17T00:00:00Z'), receivedAt: null, items: [],
  };
  const make = (pr = basePr) => {
    const prisma: any = {
      purchaseRequest: { findUniqueOrThrow: jest.fn().mockResolvedValue(pr), update: jest.fn().mockResolvedValue({ ...pr }) },
      prActivity: { create: jest.fn().mockResolvedValue({}) },
      // the requester's roles, which the approval's rank rule reads (2026-12-01)
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'creator', role: 'sales', additionalRoles: [] }]) },
    };
    const outbox = outboxMock();
    return { svc: new PrService(prisma, {} as any, outbox as any), outbox };
  };

  it('submitted → the named approver only, never the submitter', async () => {
    const { svc, outbox } = make();
    await svc.changeStatus('pr1', 'creator', 'sales', 'submitted');
    expect(events(outbox)).toEqual([['pr_submitted', ['approver']]]);
  });

  it('submitted with no approver → the managers, minus the actor', async () => {
    const { svc, outbox } = make({ ...basePr, approverId: null } as any);
    await svc.changeStatus('pr1', 'actor', 'manager', 'submitted');
    expect(events(outbox)).toEqual([['pr_submitted', ['mgr1', 'mgr2']]]);
  });

  it('rejected → requester + responsible person, with the reason in the body', async () => {
    const { svc, outbox } = make({ ...basePr, status: 'waiting_approval' } as any);
    await svc.changeStatus('pr1', 'mgr1', 'manager', 'rejected', 'Over budget');
    expect(events(outbox)).toEqual([['pr_rejected', ['creator', 'user-of-emp1']]]);
    expect(outbox.emit.mock.calls[0][2].body).toContain('Over budget');
  });

  it('a double-click (same prior state) produces the same ref, so the outbox dedups it', async () => {
    const a = make(); const b = make();
    await a.svc.changeStatus('pr1', 'creator', 'sales', 'submitted');
    await b.svc.changeStatus('pr1', 'creator', 'sales', 'submitted');
    expect(a.outbox.emit.mock.calls[0][2].refId).toBe(b.outbox.emit.mock.calls[0][2].refId);
  });
});

describe('Inventory stock_low', () => {
  const make = (opts: { before: number; reorderPoint: number; emitFails?: boolean }) => {
    let total = opts.before;
    const prisma: any = {
      stockBalance: {
        findUnique: jest.fn(async (q: any) => (q.where.itemId_locationId ? { id: 'bal1' } : { qty: total })),
        create: jest.fn(), update: jest.fn(async (q: any) => { total = q.data.qty; return {}; }),
        aggregate: jest.fn(async () => ({ _sum: { qty: total } })),
      },
      stockTransaction: { create: jest.fn().mockResolvedValue({}) },
      // no approved material requests: nothing is promised, so no move is refused for it
      materialRequest: { findMany: jest.fn().mockResolvedValue([]) },
      posmItem: {
        update: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue({ code: 'BR-01', name: 'Brochure', unit: 'pcs', reorderPoint: opts.reorderPoint }),
      },
      $executeRawUnsafe: jest.fn().mockResolvedValue(1),
    };
    prisma.$transaction = jest.fn((cb: any) => cb(prisma));
    const outbox = outboxMock();
    if (opts.emitFails) outbox.emit.mockRejectedValue(new Error('smtp down'));
    return { svc: new InventoryService(prisma, outbox as any), outbox };
  };
  const actor = { userId: 'actor', role: 'manager' };

  it('fires when an issue crosses the reorder point', async () => {
    const { svc, outbox } = make({ before: 12, reorderPoint: 10 });
    await svc.post(actor, { itemId: 'i1', locationId: 'l1', type: 'issue', qty: 5 });
    expect(events(outbox)).toEqual([['stock_low', ['mgr1', 'mgr2']]]);
  });

  it('stays quiet when already below, and on receipts', async () => {
    const low = make({ before: 8, reorderPoint: 10 });
    await low.svc.post(actor, { itemId: 'i1', locationId: 'l1', type: 'issue', qty: 2 });
    const rec = make({ before: 12, reorderPoint: 10 });
    await rec.svc.post(actor, { itemId: 'i1', locationId: 'l1', type: 'receive', qty: 5 });
    expect(low.outbox.emit).not.toHaveBeenCalled();
    expect(rec.outbox.emit).not.toHaveBeenCalled();
  });

  it('a failing notification never fails the stock move', async () => {
    const { svc } = make({ before: 12, reorderPoint: 10, emitFails: true });
    await expect(svc.post(actor, { itemId: 'i1', locationId: 'l1', type: 'issue', qty: 5 })).resolves.toEqual({ id: expect.any(String), balanceAfter: 7 });
  });
});

describe('External message sent', () => {
  const make = (lineOk: boolean) => {
    const prisma: any = {
      promotionMessage: { findUnique: jest.fn().mockResolvedValue({ id: 'm1', scope: 'external', title: 'Hi', body: 'Body', promotionId: 'p1' }) },
      promotionMessageSend: { create: jest.fn().mockResolvedValue({ id: 'send1' }) },
      promotion: { findUnique: jest.fn().mockResolvedValue({ title: 'Promo', authorId: 'author' }) },
    };
    const outbox = outboxMock();
    const line = { pushText: jest.fn().mockResolvedValue(lineOk) };
    return { svc: new MessageService(prisma, {} as any, line as any, outbox as any), outbox };
  };

  it('announces a successful send to the author and managers', async () => {
    const { svc, outbox } = make(true);
    await svc.send({ userId: 'actor', role: 'manager' }, 'm1', { channel: 'line', target: 'U123' });
    expect(events(outbox)).toEqual([['promo_message_sent', ['author', 'mgr1', 'mgr2']]]);
    // the recipient's LINE id never appears in the notification
    expect(JSON.stringify(outbox.emit.mock.calls[0][2])).not.toContain('U123');
  });

  it('does not announce a failed send', async () => {
    const { svc, outbox } = make(false);
    await svc.send({ userId: 'actor', role: 'manager' }, 'm1', { channel: 'line', target: 'U123' });
    expect(outbox.emit).not.toHaveBeenCalled();
  });

  it('internal messages still never reach the send path', async () => {
    const { svc, outbox } = make(true);
    (svc as any).prisma.promotionMessage.findUnique.mockResolvedValue({ id: 'm1', scope: 'internal', body: 'x', promotionId: 'p1' });
    await expect(svc.send({ userId: 'actor', role: 'manager' }, 'm1', { channel: 'line', target: 'U1' })).rejects.toThrow();
    expect(outbox.emit).not.toHaveBeenCalled();
  });
});

describe('Construction reminders', () => {
  const make = (round: any) => {
    const prisma: any = { constructionRound: { findMany: jest.fn().mockResolvedValue([round]) } };
    const outbox = outboxMock();
    return { job: new ConstructionReminders(prisma, outbox as any), outbox };
  };
  // A due date is a @db.Date key and the times are Bangkok wall-clock (owner, 2026-11-19) - explicit,
  // so the cases mean the same on a UTC server and on a machine in Bangkok.
  const key = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
  const bkk = (y: number, m: number, d: number, h = 0) => new Date(Date.UTC(y, m, d, h - 7));
  const schedule = { project: 'Tower A', deadlineTime: '17:00', remindBeforeDays: 2, remindAfterDays: 1, isActive: true, responsibleId: 'emp9', approverId: 'approver' };

  it('due today → the responsible person', async () => {
    const { job, outbox } = make({ id: 'r1', reviewStatus: 'pending', dueDate: key(2026, 8, 20), schedule });
    await job.run(bkk(2026, 8, 20, 9));
    expect(events(outbox)).toEqual([['construction_due', ['user-of-emp9']]]);
  });

  it('overdue → the responsible person and the approver', async () => {
    const { job, outbox } = make({ id: 'r1', reviewStatus: 'pending', dueDate: key(2026, 8, 20), schedule });
    await job.run(bkk(2026, 8, 22, 9));
    expect(events(outbox)).toEqual([['construction_overdue', ['user-of-emp9', 'approver']]]);
  });

  it('can be switched off', async () => {
    const { job, outbox } = make({ id: 'r1', reviewStatus: 'pending', dueDate: key(2026, 8, 20), schedule });
    process.env.NOTIFICATION_OUTBOX_REMINDERS_DISABLED = 'true';
    try { await job.run(bkk(2026, 8, 20, 9)); } finally { delete process.env.NOTIFICATION_OUTBOX_REMINDERS_DISABLED; }
    expect(outbox.emit).not.toHaveBeenCalled();
  });
});

describe('Training attempt', () => {
  it('pass → result to the assigner, certificate to the learner', async () => {
    const prisma: any = {
      trainingCourse: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', title: 'SOP', version: 2, passingScore: 50 }) },
      trainingQuestion: { findMany: jest.fn().mockResolvedValue([{ correctIndex: 1 }, { correctIndex: 0 }]) },
      trainingAttempt: { count: jest.fn().mockResolvedValue(0), create: jest.fn().mockResolvedValue({ id: 'att1', attemptNo: 1 }), update: jest.fn() },
      trainingAssignment: { findUnique: jest.fn().mockResolvedValue({ assignedById: 'mgr1' }) },
      employee: { findUnique: jest.fn().mockResolvedValue({ name: 'Nok' }) },
    };
    const storage = { savePrivate: jest.fn().mockResolvedValue({ path: 'private/cert.pdf' }) };
    const outbox = outboxMock();
    const svc = new TrainingTestService(prisma, storage as any, outbox as any);
    const res = await svc.submit({ userId: 'learner', employeeId: 'emp1' }, 'c1', [1, 0]);
    expect(res.passed).toBe(true);
    expect(events(outbox)).toEqual([['attempt_passed', ['mgr1']], ['certificate_issued', ['learner']]]);
  });
});
