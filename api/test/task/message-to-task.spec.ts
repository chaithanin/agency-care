import { createHmac } from 'crypto';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ChatService } from '../../src/chat/chat.service';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';
import { MetaWhatsAppService } from '../../src/integrations/meta/meta-whatsapp.service';
import { ManagementService } from '../../src/management/management.service';
import { WhatsAppWebhookController } from '../../src/notification/whatsapp-webhook.controller';
import { LinkedTaskService } from '../../src/task-link/linked-task.service';
import { chatMessageOf, chatSourceId } from '../../src/task-link/task-link.rules';
import { mayOpenTask } from '../../src/task/task-edit.rules';
import { TaskService } from '../../src/task/task.service';
import { DETAILS_MAX, TITLE_MAX, taskDetailsFrom, taskTitleFrom } from '../../../web/src/utils/messageTask';

/**
 * A message becomes a task (owner, 2026-12-07): from the employee chat, and from a customer's
 * WhatsApp message. One task per message, linked both ways, closed like any other task.
 */
const ANN = { id: 'u-ann', role: 'manager', activeRole: 'manager' } as never;
const BEN = { id: 'u-ben', role: 'sales', activeRole: 'sales' } as never;
const EMP: Record<string, { id: string; userId: string; name: string }> = {
  'u-ann': { id: 'e-ann', userId: 'u-ann', name: 'Ann' },
  'u-ben': { id: 'e-ben', userId: 'u-ben', name: 'Ben' },
  'u-cat': { id: 'e-cat', userId: 'u-cat', name: 'Cat' },
};
const ROLE: Record<string, string> = { 'u-ann': 'manager', 'u-ben': 'sales', 'u-cat': 'sales' };
/** A task about a customer has its follow-up day and time (task-due.rules.ts). */
const WHEN = { dueDate: '2099-01-15', dueTime: '10:00' };

function world() {
  const tasks: any[] = [];
  const messages: any[] = [
    { id: 'm1', conversationId: 'c1', senderId: 'u-ben', body: 'Please send the price list\nto Siam Agency', deletedAt: null, createdAt: new Date() },
    { id: 'm2', conversationId: 'c1', senderId: 'u-ben', body: null, deletedAt: new Date(), createdAt: new Date() },
  ];
  const wa: any[] = [{ id: 'w1', waId: '66812345678', customerLeadId: 'lead1', direction: 'in', type: 'text', text: 'Can I visit on Friday?', sentAt: new Date(), status: null }];
  const members: Record<string, string[]> = { c1: ['u-ann', 'u-ben'] };
  const prisma: any = {
    task: {
      findUnique: jest.fn(async ({ where }: any) => {
        const k = where.sourceType_sourceId;
        return tasks.find((t) => (k ? t.sourceType === k.sourceType && t.sourceId === k.sourceId : t.id === where.id)) ?? null;
      }),
      findMany: jest.fn(async ({ where }: any) => tasks.filter((t) => (where.sourceType
        ? t.sourceType === where.sourceType && where.sourceId.in.includes(t.sourceId) : t.customerLeadId === where.customerLeadId))),
      create: jest.fn(async ({ data }: any) => {
        if (data.sourceId && tasks.some((t) => t.sourceType === data.sourceType && t.sourceId === data.sourceId)) throw Object.assign(new Error('unique'), { code: 'P2002' });
        const t = { id: `t${tasks.length + 1}`, status: 'pending', createdAt: new Date(), dueDate: null, ...data };
        tasks.push(t);
        return t;
      }),
    },
    employee: {
      findUnique: jest.fn(async ({ where }: any) => EMP[where.userId] ?? null),
      findFirst: jest.fn(async ({ where }: any) => EMP[where.userId] ?? null),
      findMany: jest.fn(async ({ where }: any) => Object.values(EMP).filter((e) => where.id.in.includes(e.id))),
    },
    user: { findUnique: jest.fn(async ({ where }: any) => (EMP[where.id] ? { id: where.id, role: ROLE[where.id], employee: { id: EMP[where.id].id } } : null)) },
    customerLead: { findUnique: jest.fn(async ({ where }: any) => (where.id === 'lead1' ? { id: 'lead1', name: 'Somchai' } : null)) },
    chatMessage: {
      findUnique: jest.fn(async ({ where }: any) => messages.find((m) => m.id === where.id) ?? null),
      findMany: jest.fn(async () => messages.filter((m) => !m.deletedAt)),
    },
    chatMember: {
      findFirst: jest.fn(async ({ where }: any) => (members[where.conversationId]?.includes(where.userId) ? { id: 'mem' } : null)),
      findMany: jest.fn(async ({ where }: any) => (members[where.conversationId] ?? []).map((userId) => ({ userId }))),
      count: jest.fn(async ({ where }: any) => (members[where.conversationId]?.includes(where.userId) ? 1 : 0)),
    },
    waMessage: {
      findUnique: jest.fn(async ({ where }: any) => wa.find((m) => m.id === where.id) ?? null),
      findFirst: jest.fn(async ({ where }: any) => wa.find((m) => m.id === where.id && m.customerLeadId === where.customerLeadId) ?? null),
      findMany: jest.fn(async () => [...wa]),
    },
    taskComment: { count: jest.fn(async () => 0) },
  };
  const notif = { createInAppFor: jest.fn(async () => null) };
  const svc = new TaskService(prisma, {} as never, {} as never, { log: jest.fn() } as never, {} as never, notif as never, {} as never);
  const realtime = { emitToUser: jest.fn() };
  const chat = new ChatService(prisma, {} as never, realtime as never, {} as never, svc);
  const whatsapp = new MetaWhatsAppService(prisma, { log: jest.fn() } as never, {} as never, svc);
  return { prisma, tasks, svc, chat, whatsapp, realtime, notif, members };
}

describe('from the employee chat', () => {
  it('a member makes it, it is linked to the message, and the others are told to refresh', async () => {
    const w = world();
    const t: any = await w.chat.makeTask(ANN, 'm1', { title: 'Send the price list', assignedToId: 'e-ben' } as never);
    expect(t).toMatchObject({ title: 'Send the price list', assignedToId: 'e-ben', createdById: 'e-ann', sourceType: 'chat_message', sourceId: 'c1:m1' });
    expect(w.realtime.emitToUser.mock.calls.map((c) => c[0]).sort()).toEqual(['u-ann', 'u-ben']);
    // the person given the work is told, the way any task tells them
    expect(w.notif.createInAppFor).toHaveBeenCalledWith('task_assigned', 'u-ben', expect.anything(), expect.anything(), 'task_assigned', expect.anything());
  });

  it('somebody outside the conversation cannot, and nothing is made', async () => {
    const w = world();
    await expect(w.chat.makeTask({ id: 'u-cat', role: 'sales', activeRole: 'sales' } as never, 'm1', { title: 'x' } as never)).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.tasks).toHaveLength(0);
  });

  it('a deleted message has nothing to make a task from', async () => {
    const w = world();
    await expect(w.chat.makeTask(ANN, 'm2', { title: 'x' } as never)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('one task per message, also for two people at the same moment', async () => {
    const w = world();
    await w.chat.makeTask(ANN, 'm1', { title: 'First' } as never);
    await expect(w.chat.makeTask(BEN, 'm1', { title: 'Second' } as never)).rejects.toBeInstanceOf(ConflictException);

    const race = world();
    race.prisma.task.findUnique.mockResolvedValue(null); // both looked before either had written
    const r = await Promise.allSettled([race.chat.makeTask(ANN, 'm1', { title: 'A' } as never), race.chat.makeTask(BEN, 'm1', { title: 'B' } as never)]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason).toBeInstanceOf(ConflictException);
    expect(race.tasks).toHaveLength(1);
  });

  it('the ordinary rules of a task still apply: sales only for themselves, and no repeating', async () => {
    const w = world();
    await expect(w.chat.makeTask(BEN, 'm1', { title: 'x', assignedToId: 'e-ann' } as never)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.chat.makeTask(BEN, 'm1', { title: 'x', isRecurring: true, recurringFreq: 'daily' } as never)).rejects.toBeInstanceOf(BadRequestException);
    const t: any = await w.chat.makeTask(BEN, 'm1', { title: 'x' } as never);
    expect(t.assignedToId).toBe('e-ben');
  });

  it('a body cannot choose the link itself', async () => {
    const w = world();
    const t: any = await w.chat.makeTask(ANN, 'm1', { title: 'x', sourceType: 'approval_request', sourceId: 'r1', dealId: 'd1' } as never);
    expect(t).toMatchObject({ sourceType: 'chat_message', sourceId: 'c1:m1' });
    expect(t.dealId).toBeUndefined();
  });

  it('the conversation shows the task to everybody in it, and opens only for the people on it', async () => {
    const w = world();
    w.members.c1.push('u-cat');
    await w.chat.makeTask(ANN, 'm1', { title: 'x', assignedToId: 'e-ben' } as never);
    const seen = async (u: string) => (await w.chat.getMessages(u, 'c1', { limit: 50 })).messages.find((m) => m.id === 'm1')!.task;
    expect(await seen('u-ben')).toEqual({ id: 't1', status: 'pending', canOpen: true });
    expect(await seen('u-cat')).toEqual({ id: 't1', status: 'pending', canOpen: false });
  });

  it('a failure to read tasks never hides the conversation', async () => {
    const w = world();
    w.prisma.task.findMany.mockRejectedValue(new Error('db'));
    const r = await w.chat.getMessages('u-ben', 'c1', { limit: 50 });
    expect(r.messages[0].task).toBeNull();
  });

  it('the task links back to the chat for its members only', async () => {
    const w = world();
    const mgmt = new ManagementService(w.prisma, {} as never, {} as never);
    const origin = (u: unknown) => (mgmt as any).chatOrigin(u, { sourceType: 'chat_message', sourceId: 'c1:m1' });
    expect(await origin(BEN)).toEqual({ kind: 'message', id: 'm1', path: '/chat/c1', label: 'Chat message' });
    expect(await origin({ id: 'u-cat' })).toBeNull();
    expect(await (mgmt as any).chatOrigin(BEN, { sourceType: 'approval_request', sourceId: 'c1:m1' })).toBeNull();
  });
});

describe("from a customer's WhatsApp message", () => {
  it('it is about the customer the message belongs to, whatever the body says', async () => {
    const w = world();
    const t: any = await w.whatsapp.makeTask(ANN, 'w1', { title: 'Arrange the visit', customerLeadId: 'somebody-else', customerName: 'X', ...WHEN } as never);
    expect(t).toMatchObject({ customerLeadId: 'lead1', customerName: 'Somchai', sourceType: 'wa_message', sourceId: 'w1' });
    expect((await w.whatsapp.thread('66812345678', { id: 'u-ann' })).messages[0].task).toEqual({ id: 't1', status: 'pending', canOpen: true });
  });

  it("on the customer page: only with access to the customer, and only that customer's messages", async () => {
    const w = world();
    const make = (allowed: boolean) => {
      const svc = new CustomerLeadService(w.prisma, {} as never, {} as never, {} as never, {} as never, undefined, undefined, w.svc);
      jest.spyOn(svc as any, 'canEditLead').mockResolvedValue(allowed);
      jest.spyOn(svc as any, 'worksOnLeadDeal').mockResolvedValue(false);
      return svc;
    };
    await expect(make(false).whatsappTask('lead1', 'w1', { title: 'x' } as never, BEN)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(make(false).customerTasks('lead1', BEN)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(make(true).whatsappTask('lead2', 'w1', { title: 'x' } as never, BEN)).rejects.toBeInstanceOf(NotFoundException);
    // a task about a customer is a follow-up: no day and time, no task (owner, 2026-12-09, 53.jpg)
    await expect(make(true).whatsappTask('lead1', 'w1', { title: 'x' } as never, BEN)).rejects.toBeInstanceOf(BadRequestException);
    await make(true).whatsappTask('lead1', 'w1', { title: 'x', ...WHEN } as never, BEN);
    const rows = await make(true).customerTasks('lead1', BEN);
    expect(rows).toEqual([expect.objectContaining({ id: 't1', title: 'x', people: ['Ben'], canOpen: true })]);
  });
});

describe('closing it', () => {
  const linked = new LinkedTaskService({} as never);
  it.each(['chat_message', 'wa_message', 'meeting_agenda', 'meeting_attend', 'week_plan'])('a task from %s closes like any other', async (sourceType) => {
    for (const next of ['done', 'cancelled']) {
      await expect(linked.beforeTaskStatus({ id: 't', status: 'pending', sourceType, sourceId: 'a:b' }, next, { id: 'u' })).resolves.toBeNull();
    }
    // no record to decide, so the task page keeps its ordinary buttons
    await expect(linked.describe({ id: 't', status: 'pending', sourceType, sourceId: 'a:b' }, { id: 'u' })).resolves.toBeNull();
  });
});

describe('who may open a task', () => {
  const task = { assignedToId: 'e-ben', assigneeIds: ['e-ben'], createdById: 'e-ann' };
  it('management, the people on it, and whoever made it by either id', () => {
    expect(mayOpenTask({ id: 'x', role: 'admin' }, null, task)).toBe(true);
    expect(mayOpenTask({ id: 'u-ben', role: 'sales' }, 'e-ben', task)).toBe(true);
    expect(mayOpenTask({ id: 'u-ann', role: 'closer' }, 'e-ann', task)).toBe(true);
    expect(mayOpenTask({ id: 'u-ann', role: 'closer' }, 'e-ann', { ...task, createdById: 'u-ann' })).toBe(true);
    expect(mayOpenTask({ id: 'u-cat', role: 'sales' }, 'e-cat', task)).toBe(false);
  });
  it('no employee record and no creator is not a match', () => {
    expect(mayOpenTask({ id: 'u', role: 'hr' }, null, { assignedToId: null, assigneeIds: [], createdById: null })).toBe(false);
  });
});

describe('what the task starts out saying', () => {
  const m = { text: '\n  Please send the price list \nto Siam Agency', from: 'Ben', at: '07/12/2026 10:00' };
  it('the first line is the title, the details keep all of it with who and when', () => {
    expect(taskTitleFrom(m)).toBe('Please send the price list');
    expect(taskDetailsFrom(m)).toBe('Message from Ben, 07/12/2026 10:00:\nPlease send the price list \nto Siam Agency');
  });
  it('a file with no words', () => {
    expect(taskTitleFrom({ text: null, from: 'Ben', files: ['plan.pdf'] })).toBe('Ben: plan.pdf');
    expect(taskDetailsFrom({ text: null, from: 'Ben', at: 'now', files: ['plan.pdf'] })).toBe('Message from Ben, now:\nFiles in the chat: plan.pdf');
  });
  it('long text fits what the server and the form accept', () => {
    const long = { ...m, text: '🙂'.repeat(5000) };
    expect(Array.from(taskTitleFrom(long)).length).toBeLessThanOrEqual(TITLE_MAX);
    expect(taskTitleFrom(long).length).toBeLessThanOrEqual(200); // CreateTaskDto title
    expect(taskDetailsFrom(long).length).toBeLessThanOrEqual(DETAILS_MAX);
    expect(taskTitleFrom(long).endsWith('…')).toBe(true);
  });
  it('the chat link survives the round trip', () => {
    expect(chatMessageOf({ sourceType: 'chat_message', sourceId: chatSourceId('c', 'm') })).toEqual({ conversationId: 'c', messageId: 'm' });
    expect(chatMessageOf({ sourceType: 'chat_message', sourceId: 'broken' })).toBeNull();
  });
});

describe('the WhatsApp staff bot only listens to Meta', () => {
  const call = async (env: Record<string, string>, sign?: string) => {
    const raw = Buffer.from(JSON.stringify({ entry: [] }));
    const ctl = new WhatsAppWebhookController({ get: (k: string) => env[k] } as never, {} as never, {} as never, {} as never);
    const handle = jest.spyOn(ctl as any, 'handle').mockResolvedValue(undefined);
    const res: any = { code: 200, status(c: number) { this.code = c; return this; }, send() { return this; }, json() { return this; } };
    await ctl.incoming({ body: {}, rawBody: raw } as never, res, sign && `sha256=${createHmac('sha256', sign).update(raw).digest('hex')}`);
    await new Promise((r) => setImmediate(r));
    return { code: res.code, handled: handle.mock.calls.length };
  };
  it('signed with the app secret: taken', async () => {
    expect(await call({ META_APP_SECRET: 's' }, 's')).toEqual({ code: 200, handled: 1 });
    expect(await call({ META_APP_SECRET: 's', WHATSAPP_APP_SECRET: 'own' }, 'own')).toEqual({ code: 200, handled: 1 });
  });
  it('unsigned, wrongly signed, or no secret set: refused', async () => {
    expect(await call({ META_APP_SECRET: 's' })).toEqual({ code: 403, handled: 0 });
    expect(await call({ META_APP_SECRET: 's' }, 'guess')).toEqual({ code: 403, handled: 0 });
    expect(await call({}, 's')).toEqual({ code: 403, handled: 0 });
  });
});
