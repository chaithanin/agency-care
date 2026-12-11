import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RecordChatService } from '../../src/record-chat/record-chat.service';
import { ManagementService } from '../../src/management/management.service';
import { TaskService } from '../../src/task/task.service';
import { AgencyOnboardingService, type PlanTaskOpened } from '../../src/agency-onboarding/agency-onboarding.service';
import {
  ONBOARDING_PLAN_SOURCE, asksSeller, assignedByOf, hasReplied, isDoneEvent, matrixCells, planStep,
} from '../../src/agency-onboarding/onboarding-work.rules';
import type { Row } from '../support/memory-db';
import { world } from '../seller-follow-up/fixtures';

/**
 * The owner, 2026-12-10, on an onboarding card: "communicate with the seller right here, ring them, every
 * message from anybody but the seller becomes a task of theirs, pending until they reply here and mark it
 * done", and the seller's whole onboarding in their tasks until it is complete.
 *
 * Anna is the seller of Siam Property's onboarding and Ben took part in it. Cat is another seller, Mgr a
 * manager. Everything runs on the real services and an in-memory database.
 */
const person = (key: string, role: string) => ({ id: `u-${key}`, name: key[0].toUpperCase() + key.slice(1), role, isActive: true });
const as = (key: string, role = 'sales') => ({ id: `u-${key}`, name: key[0].toUpperCase() + key.slice(1), role, activeRole: role }) as any;
const ANNA = as('anna'), BEN = as('ben'), CAT = as('cat'), MGR = as('mgr', 'manager');

function onbWorld(phase: Row = {}) {
  const w = world({
    user: ['anna', 'ben', 'cat'].map((k) => person(k, 'sales')).concat(person('mgr', 'manager')),
    employee: ['anna', 'ben', 'cat', 'mgr'].map((k) => ({ id: `e-${k}`, userId: `u-${k}`, name: k[0].toUpperCase() + k.slice(1), isActive: true, position: null, teamId: null, directReports: [] })),
    agency: [
      { id: 'ag1', code: 'AG-1', name: 'Siam Property', assignments: [{ isActive: true, employeeId: 'e-anna' }] },
      { id: 'ag2', code: 'AG-2', name: 'Cat Homes', assignments: [{ isActive: true, employeeId: 'e-cat' }] },
    ],
    agencyOnboardingPhase: [{
      id: 'ph1', agencyId: 'ag1', employeeId: 'e-anna', participants: [{ employeeId: 'e-ben' }], checklist: {}, data: {},
      completedAt: null, createdById: 'u-mgr', updatedAt: new Date('2026-12-01'), ...phase,
    }],
    team: [], booking: [], taskComment: [], customerLead: [], agencyOnboardingDocument: [],
  });
  for (const u of w.t.user) u.employee = w.t.employee.find((e) => e.userId === u.id) ?? null;
  const told: Array<{ to: string; title: string; type: string; link: string; ring?: string }> = [];
  const notify = { createInAppFor: jest.fn(async (_k: string, to: string, title: string, _b: string, type: string, link: string, push?: Row) => { told.push({ to, title, type, link, ring: push?.ring }); return { id: 'n' }; }) } as any;
  const management = new ManagementService(w.db as any, notify, {} as any, undefined, undefined, w.audit as any, w.svc, w.realtime as any);
  const tasks = new TaskService(w.db as any, {} as any, {} as any, w.audit as any, {} as any, notify, w.gate as any, undefined, undefined, w.svc);
  const handlers: Record<string, any> = {};
  const onboardings = new AgencyOnboardingService(w.db as any, w.audit as any, { register: (type: string, h: unknown) => { handlers[type] = h; } } as any);
  const chat = new RecordChatService(w.db as any, w.audit as any, w.realtime as any, notify, management, tasks, w.svc, onboardings);
  const questions = () => w.t.task.filter((t) => t.sourceType === 'record_message' && t.onboardingId === 'ag1');
  const open = () => questions().filter((t) => !['done', 'cancelled'].includes(t.status));
  return { ...w, chat, onboardings, handlers, told, questions, open };
}

describe('the rules', () => {
  it('a line asks the seller something when somebody else wrote it', () => {
    expect(asksSeller('u-mgr', 'u-anna')).toBe(true);
    expect(asksSeller('u-anna', 'u-anna')).toBe(false);
    expect(asksSeller('u-mgr', null)).toBe(false);
  });

  it('the seller has replied when their newest line is newer than everybody else\'s', () => {
    const at = (m: number) => new Date(Date.UTC(2026, 11, 10, 3, m));
    expect(hasReplied([], 'u-anna')).toBe(false);
    expect(hasReplied([{ authorId: 'u-mgr', createdAt: at(1) }], 'u-anna')).toBe(false);
    expect(hasReplied([{ authorId: 'u-mgr', createdAt: at(1) }, { authorId: 'u-anna', createdAt: at(2) }], 'u-anna')).toBe(true);
    expect(hasReplied([{ authorId: 'u-anna', createdAt: at(2) }, { authorId: 'u-mgr', createdAt: at(3) }], 'u-anna')).toBe(false);
  });

  it('the plan task: made for an assigned seller, kept while open, closed with the onboarding', () => {
    expect(planStep({ employeeId: null }, null)).toBe('none');
    expect(planStep({ employeeId: 'e1' }, null)).toBe('create');
    expect(planStep({ employeeId: 'e1' }, { status: 'pending' })).toBe('update');
    expect(planStep({ employeeId: 'e1', completedAt: new Date() }, { status: 'in_progress' })).toBe('close');
    expect(planStep({ employeeId: 'e1', completedAt: new Date() }, { status: 'done' })).toBe('none');
  });

  it('who assigned the seller: the onboarding\'s Assign, else the agency\'s assignment, else who started it', () => {
    const own = { userId: 'u-lead', createdAt: '2026-12-02', entity: 'agency_onboarding', metadata: { kind: 'assigned', field: 'Assigned Seller' } };
    const agencyRow = { userId: 'u-admin', createdAt: '2026-12-03', entity: 'agency', metadata: { employeeId: 'e1' } };
    const other = { userId: 'u-x', createdAt: '2026-12-04', entity: 'agency', metadata: { employeeId: 'e9' } };
    expect(assignedByOf({ employeeId: 'e1', createdById: 'u-mgr' }, [agencyRow, own, other])).toEqual({ userId: 'u-lead', via: 'onboarding' });
    expect(assignedByOf({ employeeId: 'e1', createdById: 'u-mgr' }, [agencyRow, other])).toEqual({ userId: 'u-admin', via: 'assignment' });
    expect(assignedByOf({ employeeId: 'e1', createdById: 'u-mgr' }, [other])).toEqual({ userId: 'u-mgr', via: 'started' });
    expect(assignedByOf({ employeeId: null, createdById: 'u-mgr' }, [own])).toBeNull();
  });

  it('on the matrix: items done count on their day; an open onboarding is in today\'s plan', () => {
    expect(isDoneEvent({ kind: 'changed', field: 'Checklist · Call', after: 'Done' })).toBe(true);
    expect(isDoneEvent({ kind: 'changed', field: 'Checklist · Call', after: 'Not done' })).toBe(false);
    expect(isDoneEvent({ kind: 'changed', field: 'Chat', after: 'Message posted' })).toBe(false);
    const ev = (agency: string, iso: string, metadata: Row) => ({ entityId: agency, createdAt: new Date(iso), metadata, who: 'Anna' });
    const cells = matrixCells(
      [ev('ag1', '2026-12-09T03:00:00Z', { kind: 'uploaded', field: 'Document · ID card', after: 'Uploaded' }), ev('ag1', '2026-12-09T04:00:00Z', { kind: 'assigned', field: 'Assigned Seller' }), ev('agX', '2026-12-09T03:00:00Z', { kind: 'uploaded' })],
      [{ agencyId: 'ag1', completedAt: null }], ['2026-12-09', '2026-12-10'], '2026-12-10', (d) => d.toISOString().slice(0, 10),
    );
    expect(cells).toEqual([
      { agencyId: 'ag1', date: '2026-12-09', done: 1, items: ['Document · ID card: Uploaded (Anna)'], planned: false },
      { agencyId: 'ag1', date: '2026-12-10', done: 0, items: [], planned: true },
    ]);
  });
});

describe('who sees the chat of an onboarding', () => {
  it('its seller, those who took part and a manager; not another seller', async () => {
    const w = onbWorld();
    for (const who of [ANNA, BEN, MGR]) await expect(w.chat.read(who, 'agency_onboarding', 'ag1')).resolves.toBeTruthy();
    await expect(w.chat.read(CAT, 'agency_onboarding', 'ag1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(w.chat.write(CAT, 'agency_onboarding', 'ag1', 'hello', [])).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.t.taskComment).toEqual([]);
  });

  it('the chat of an onboarding nobody may open is refused rather than shown', async () => {
    const w = onbWorld();
    const bare = new RecordChatService(w.db as any, w.audit as any, w.realtime as any, {} as any, {} as any, { tasksOfMessages: async () => new Map() } as any, w.svc);
    await expect(bare.read(ANNA, 'agency_onboarding', 'ag1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('a message to the seller is a task of theirs until answered', () => {
  it('a supervisor\'s message opens ONE pending task for the seller, and rings them', async () => {
    const w = onbWorld();
    const r = await w.chat.write(MGR, 'agency_onboarding', 'ag1', 'Where is the ID card?', []);
    expect(w.open()).toHaveLength(1);
    expect(w.open()[0]).toMatchObject({
      id: r.question, title: 'Answer in the onboarding chat: Siam Property', status: 'pending', tag: 'onboarding',
      assignedToId: 'e-anna', assigneeIds: ['e-anna'], agencyId: 'ag1', onboardingId: 'ag1', sourceId: r.id,
    });
    const rung = w.told.find((n) => n.to === 'u-anna')!;
    expect(rung).toMatchObject({ title: 'Mgr needs your answer: Siam Property', type: 'record_chat', link: '/onboarding?agency=ag1#chat', ring: 'bell' });
    // Ben took part: he is told, not asked
    expect(w.told.find((n) => n.to === 'u-ben')?.title).toBe('Mgr wrote: Siam Property');
  });

  it('a second message, from anybody but the seller, reuses the open task', async () => {
    const w = onbWorld();
    await w.chat.write(MGR, 'agency_onboarding', 'ag1', 'Where is the ID card?', []);
    await w.chat.write(BEN, 'agency_onboarding', 'ag1', 'And the bank book', []);
    expect(w.open()).toHaveLength(1);
    expect(w.open()[0].description).toContain('And the bank book');
  });

  it('the seller\'s own message asks nobody', async () => {
    const w = onbWorld();
    await w.chat.write(ANNA, 'agency_onboarding', 'ag1', 'I will visit tomorrow', []);
    expect(w.questions()).toEqual([]);
  });

  it('the seller sees it waiting; Answered is refused until they reply, then closes it', async () => {
    const w = onbWorld();
    const { question } = await w.chat.write(MGR, 'agency_onboarding', 'ag1', 'Where is the ID card?', []);
    const before = await w.chat.read(ANNA, 'agency_onboarding', 'ag1');
    expect(before.waiting).toMatchObject({ seller: { userId: 'u-anna', name: 'Anna' }, mine: true, replied: false });
    expect(before.waiting!.questions.map((q) => q.taskId)).toEqual([question]);
    // others see whom it waits for, and may not mark it
    expect((await w.chat.read(MGR, 'agency_onboarding', 'ag1')).waiting).toMatchObject({ mine: false, replied: false });
    await expect(w.chat.answered(MGR, 'agency_onboarding', 'ag1')).rejects.toBeInstanceOf(BadRequestException);

    await expect(w.chat.answered(ANNA, 'agency_onboarding', 'ag1')).rejects.toThrow('Reply in the chat first');
    expect(w.open()).toHaveLength(1);

    await w.chat.write(ANNA, 'agency_onboarding', 'ag1', 'Sent it by LINE this morning', []);
    expect((await w.chat.read(ANNA, 'agency_onboarding', 'ag1')).waiting).toMatchObject({ replied: true });
    await expect(w.chat.answered(ANNA, 'agency_onboarding', 'ag1')).resolves.toEqual({ answered: 1 });
    expect(w.open()).toEqual([]);
    expect(w.questions()[0].status).toBe('done');
    expect((await w.chat.read(MGR, 'agency_onboarding', 'ag1')).waiting!.questions).toEqual([]);
    // and the one who asked is told of the reply
    expect(w.told.filter((n) => n.to === 'u-mgr').map((n) => n.title)).toEqual(['Anna wrote: Siam Property']);
  });

  it('"Send & mark answered" replies and closes in one go', async () => {
    const w = onbWorld();
    await w.chat.write(MGR, 'agency_onboarding', 'ag1', 'Where is the ID card?', []);
    const r = await w.chat.write(ANNA, 'agency_onboarding', 'ag1', 'Uploaded now', [], true);
    expect(r.answered).toBe(1);
    expect(w.open()).toEqual([]);
  });

  it('the task\'s own page shows the same conversation, and a question asked there reuses it', async () => {
    const w = onbWorld();
    const { question } = await w.chat.write(MGR, 'agency_onboarding', 'ag1', 'Where is the ID card?', []);
    const onTask = await w.chat.read(ANNA, 'task', question!);
    expect(onTask.root).toEqual({ type: 'agency_onboarding', id: 'ag1' });
    expect(onTask.messages.map((m) => m.body)).toEqual(['Where is the ID card?']);
    await w.chat.write(MGR, 'task', question!, 'Any news?', []);
    expect(w.open()).toHaveLength(1);
    expect((await w.chat.read(ANNA, 'agency_onboarding', 'ag1')).messages.map((m) => m.body)).toEqual(['Where is the ID card?', 'Any news?']);
  });
});

describe('what a card shows: the seller, who assigned them, the last activity', () => {
  it('faces by login, the onboarding\'s Assign over the agency\'s, the newest event of any kind', async () => {
    const w = onbWorld();
    const at = (iso: string) => new Date(iso);
    w.t.auditLog = [
      { id: 'a1', userId: 'u-admin', action: 'assign', entity: 'agency', entityId: 'ag1', createdAt: at('2026-12-01T03:00:00Z'), metadata: { employeeId: 'e-anna' } },
      { id: 'a2', userId: 'u-lea', action: 'assign', entity: 'agency_onboarding', entityId: 'ag1', createdAt: at('2026-12-02T03:00:00Z'), metadata: { kind: 'assigned', field: 'Assigned Seller', after: 'Anna' } },
      { id: 'a3', userId: 'u-mgr', action: 'update', entity: 'agency_onboarding', entityId: 'ag1', createdAt: at('2026-12-09T03:00:00Z'), metadata: { kind: 'changed', field: 'Chat', after: 'Message posted' } },
      { id: 'a4', userId: 'u-anna', action: 'update', entity: 'agency_onboarding', entityId: 'ag1', createdAt: at('2026-12-05T03:00:00Z'), metadata: { kind: 'uploaded', field: 'Document · ID card', after: 'Uploaded' } },
    ];
    w.t.user.push({ id: 'u-lea', name: 'Lea', role: 'manager', isActive: true });
    // the in-memory database has no GROUP BY: the newest time of each onboarding's events, as SQL gives it
    (w.db as any).auditLog.groupBy = async ({ where }: Row) => {
      const max = new Map<string, Date>();
      for (const r of w.t.auditLog) {
        if (r.entity !== where.entity || !where.entityId.in.includes(r.entityId)) continue;
        if (!max.has(r.entityId) || max.get(r.entityId)! < r.createdAt) max.set(r.entityId, r.createdAt);
      }
      return [...max].map(([entityId, createdAt]) => ({ entityId, _max: { createdAt } }));
    };
    await w.chat.write(MGR, 'agency_onboarding', 'ag1', 'Where is the ID card?', []);
    const got = (await w.onboardings.peopleOf([w.t.agencyOnboardingPhase[0] as any])).get('ag1');
    expect(got).toEqual({
      sellerUserId: 'u-anna',
      assignedBy: { userId: 'u-lea', name: 'Lea', via: 'onboarding' },
      lastEvent: { at: at('2026-12-09T03:00:00Z'), text: 'Chat: Message posted', by: { userId: 'u-mgr', name: 'Mgr' } },
      openQuestions: 1,
    });
  });
});

describe('the onboarding in the seller\'s tasks', () => {
  const planTask = (w: ReturnType<typeof onbWorld>) => w.t.task.filter((t) => t.sourceType === ONBOARDING_PLAN_SOURCE);

  it('one open task for the seller and those who took part, rung once, kept in step, closed at the end', async () => {
    const w = onbWorld();
    const opened: PlanTaskOpened[] = [];
    w.onboardings.onPlanTaskOpened(async (e) => { opened.push(e); });

    await expect(w.onboardings.syncPlanTask('ag1')).resolves.toBe('created');
    expect(planTask(w)).toHaveLength(1);
    expect(planTask(w)[0]).toMatchObject({
      title: 'Complete the onboarding plan: Siam Property', status: 'pending', tag: 'onboarding', type: 'auto',
      assignedToId: 'e-anna', assigneeIds: ['e-anna', 'e-ben'], agencyId: 'ag1', onboardingId: 'ag1', sourceId: 'ag1',
    });
    // no due date: the plan has no deadline, so it is never "overdue" and never nags every two hours
    expect(planTask(w)[0].dueDate ?? null).toBeNull();
    expect(planTask(w)[0].checklist).toHaveLength(7);
    expect(opened).toEqual([{ employeeId: 'e-anna', agencyId: 'ag1', agencyName: 'Siam Property', taskId: planTask(w)[0].id }]);

    // nothing changed: nothing written, nobody rung
    await expect(w.onboardings.syncPlanTask('ag1')).resolves.toBeNull();
    expect(opened).toHaveLength(1);

    // a new seller gets the same task, and is rung
    w.t.agencyOnboardingPhase[0].employeeId = 'e-cat';
    await expect(w.onboardings.syncPlanTask('ag1')).resolves.toBe('updated');
    expect(planTask(w)).toHaveLength(1);
    expect(planTask(w)[0].assignedToId).toBe('e-cat');
    expect(opened.map((e) => e.employeeId)).toEqual(['e-anna', 'e-cat']);

    w.t.agencyOnboardingPhase[0].completedAt = new Date();
    await expect(w.onboardings.syncPlanTask('ag1')).resolves.toBe('closed');
    expect(planTask(w)[0].status).toBe('done');
  });

  it('is not closed by hand while the onboarding is open', async () => {
    const w = onbWorld();
    const h = w.handlers[ONBOARDING_PLAN_SOURCE];
    await expect(h.beforeTaskStatus({ sourceId: 'ag1' }, 'done')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(h.beforeTaskStatus({ sourceId: 'ag1' }, 'in_progress')).resolves.toBeNull();
    w.t.agencyOnboardingPhase[0].completedAt = new Date();
    await expect(h.beforeTaskStatus({ sourceId: 'ag1' }, 'done')).resolves.toBeNull();
    expect(await h.describe({ sourceId: 'ag1' })).toMatchObject({ label: 'Onboarding', path: '/onboarding?agency=ag1' });
  });

  it('the cron makes the tasks of older onboardings and closes those of finished ones', async () => {
    const w = onbWorld();
    w.t.agencyOnboardingPhase.push({ id: 'ph2', agencyId: 'ag2', employeeId: 'e-cat', participants: [], checklist: {}, completedAt: null, createdById: null });
    const r = await w.onboardings.syncPlanTasks();
    expect(r).toMatchObject({ created: 2 });
    expect(planTask(w).map((t) => t.assignedToId).sort()).toEqual(['e-anna', 'e-cat']);
  });
});
