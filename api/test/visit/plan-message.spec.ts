import { HelpRequestService, PLAN_MESSAGE_PREFIX } from '../../src/help-request/help-request.service';

const MGR = { id: 'm1', name: 'Boss', role: 'manager' } as any;
const SELLER = { id: 'u-seller', name: 'Sam', role: 'sales' } as any;

function make() {
  const prisma: any = {
    visitPlan: { findUnique: jest.fn().mockResolvedValue({ id: 'p1', agencyId: 'a1', agency: { name: 'Blue Sky' }, employee: { userId: 'u-seller' } }) },
    helpRequest: {
      findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockResolvedValue({ id: 'hr1', requestNo: 'HR-00001', subject: `${PLAN_MESSAGE_PREFIX}: Blue Sky`, agencyId: 'a1', visitPlanId: 'p1', recipientUserId: 'u-seller', requesterId: 'm1' }),
      update: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn(),
    },
    helpRequestEvent: { create: jest.fn().mockResolvedValue({}), updateMany: jest.fn().mockResolvedValue({}) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u-seller', name: 'Sam' }]) },
    employee: { findFirst: jest.fn().mockResolvedValue({ id: 'e-seller' }) },
    task: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const notif = { createInApp: jest.fn().mockResolvedValue(undefined) };
  const svc = new HelpRequestService(prisma, { log: jest.fn() } as any, { emitChange: jest.fn() } as any, notif as any,
    { notifyEmployee: jest.fn().mockResolvedValue(undefined), notifyEmployeeCard: jest.fn() } as any, {} as any);
  return { svc, prisma, notif };
}

describe('plan message (manager -> seller)', () => {
  it('only a manager/closer can send', async () => {
    await expect(make().svc.sendPlanMessage(SELLER, 'p1', 'hi')).rejects.toThrow();
  });
  it('creates the thread, rings the seller and opens ONE pending task for them', async () => {
    const { svc, prisma, notif } = make();
    const out = await svc.sendPlanMessage(MGR, 'p1', 'Please call him today');
    expect(out.helpRequestId).toBe('hr1');
    expect(prisma.helpRequest.create.mock.calls[0][0].data).toMatchObject({ recipientType: 'user', recipientUserId: 'u-seller', visitPlanId: 'p1' });
    expect(notif.createInApp).toHaveBeenCalledWith('u-seller', expect.any(String), expect.any(String), 'help_request', '/help-requests?id=hr1');
    expect(prisma.task.create.mock.calls[0][0].data).toMatchObject({ tag: 'plan_message', status: 'pending', helpRequestId: 'hr1', assignedToId: 'e-seller' });
  });
  it('does not stack a second pending task while one is open', async () => {
    const { svc, prisma } = make();
    prisma.task.findFirst.mockResolvedValue({ id: 't1' });
    await svc.sendPlanMessage(MGR, 'p1', 'ping');
    expect(prisma.task.create).not.toHaveBeenCalled();
  });
  it("the seller's reply answers (completes) the waiting task", async () => {
    const { svc, prisma } = make();
    prisma.helpRequest.findUnique.mockResolvedValue({ id: 'hr1', subject: `${PLAN_MESSAGE_PREFIX}: Blue Sky`, requesterId: 'm1', recipientUserId: 'u-seller', recipientType: 'user', status: 'pending' });
    await svc.comment(SELLER, 'hr1', 'Done, he is coming Friday');
    expect(prisma.task.updateMany.mock.calls[0][0]).toMatchObject({ where: { helpRequestId: 'hr1' }, data: { status: 'done' } });
  });
  it('reminders skip a thread that was reminded within the hour', async () => {
    const { svc, prisma, notif } = make();
    prisma.task.findMany.mockResolvedValue([{ helpRequestId: 'hr1' }]);
    prisma.helpRequest.findUnique.mockResolvedValue({ id: 'hr1', subject: 'Plan message: x', recipientUserId: 'u-seller', remindedAt: new Date() });
    expect(await svc.planMessageReminders()).toEqual({ reminded: 0 });
    expect(notif.createInApp).not.toHaveBeenCalled();
    prisma.helpRequest.findUnique.mockResolvedValue({ id: 'hr1', subject: 'Plan message: x', recipientUserId: 'u-seller', remindedAt: new Date(Date.now() - 2 * 3600000) });
    expect(await svc.planMessageReminders()).toEqual({ reminded: 1 });
  });
});
