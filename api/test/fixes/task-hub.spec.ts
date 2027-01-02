import { readFileSync } from 'fs';
import { join } from 'path';
import { ManagementService } from '../../src/management/management.service';
import {
  addresseesOf, describeTaskEvent, followUpCount, waitingForReply,
} from '../../src/management/task-conversation.rules';

/**
 * The task as one place (owner, 2026-12-05): open any task from wherever it is listed; see the
 * faces of the people on it; edit it and move its status; talk on it and name people with @; have
 * the people asked hear it ring like a phone; see who still owes an answer, how many times it was
 * chased, the customer it is about, and everything that happened to it with date and time.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => readFileSync(repo(...p), 'utf8');
const at = (iso: string) => new Date(iso);

// people: the manager who gave the task (u-boss), the seller on it (u-nick), a colleague (u-ann)
const ON_TASK = ['u-nick'];
const GIVER = 'u-boss';

describe('who a message is for', () => {
  it('a manager writing to the task: the people on it', () => {
    expect(addresseesOf({ authorId: 'u-boss' }, ON_TASK, GIVER)).toEqual(['u-nick']);
  });
  it('the seller answering: whoever gave the task', () => {
    expect(addresseesOf({ authorId: 'u-nick' }, ON_TASK, GIVER)).toEqual(['u-boss']);
  });
  it('people named with @ instead of either, never the author', () => {
    expect(addresseesOf({ authorId: 'u-boss', mentionIds: ['u-ann', 'u-boss'] }, ON_TASK, GIVER)).toEqual(['u-ann']);
  });
  it('a task nobody gave (a system task): the seller writing is for nobody in particular', () => {
    expect(addresseesOf({ authorId: 'u-nick' }, ON_TASK, null)).toEqual([]);
  });
});

describe('who still owes an answer', () => {
  it('the seller, from the first question they did not answer', () => {
    const owed = waitingForReply([
      { authorId: 'u-boss', createdAt: at('2026-12-05T02:00:00Z') },
      { authorId: 'u-boss', createdAt: at('2026-12-05T04:00:00Z'), reminder: true },
    ], ON_TASK, GIVER);
    expect(owed).toEqual([{ userId: 'u-nick', since: at('2026-12-05T02:00:00Z') }]);
  });

  it('writing anything answers - and then the manager owes the next word', () => {
    const owed = waitingForReply([
      { authorId: 'u-boss', createdAt: at('2026-12-05T02:00:00Z') },
      { authorId: 'u-nick', createdAt: at('2026-12-05T03:00:00Z') },
    ], ON_TASK, GIVER);
    expect(owed).toEqual([{ userId: 'u-boss', since: at('2026-12-05T03:00:00Z') }]);
  });

  it('a colleague asked by name owes an answer until they write; order of the input does not matter', () => {
    const lines = [
      { authorId: 'u-ann', createdAt: at('2026-12-05T05:00:00Z') },
      { authorId: 'u-boss', createdAt: at('2026-12-05T02:00:00Z'), mentionIds: ['u-ann'] },
    ];
    // Ann answered at 05:00; her answer is for the people on the task (she is not on it)
    expect(waitingForReply(lines, ON_TASK, GIVER)).toEqual([{ userId: 'u-nick', since: at('2026-12-05T05:00:00Z') }]);
    expect(waitingForReply(lines.slice(1), ON_TASK, GIVER)).toEqual([{ userId: 'u-ann', since: at('2026-12-05T02:00:00Z') }]);
  });

  it('NEGATIVE - a closed task owes nobody anything', () => {
    expect(waitingForReply([{ authorId: 'u-boss', createdAt: at('2026-12-05T02:00:00Z') }], ON_TASK, GIVER, true)).toEqual([]);
  });

  it('follow-ups are the reminders, not every comment', () => {
    expect(followUpCount([{ reminder: true }, { reminder: false }, { reminder: true }, {}])).toBe(2);
  });
});

describe('each line of the history, in words', () => {
  const people = new Map([['emp-nick', 'Nick'], ['emp-ann', 'Ann']]);
  it('status as people say it', () => {
    expect(describeTaskEvent('update', { changes: ['status'], before: { status: 'pending' }, after: { status: 'in_progress' } }))
      .toBe('Status: Assigned → Working on it');
  });
  it('several fields at once, each with before and after', () => {
    expect(describeTaskEvent('update', { changes: ['dueDate', 'priority'], before: { dueDate: '2026-12-05', priority: 'medium' }, after: { dueDate: '2026-12-08', priority: 'high' } }))
      .toBe('Due date: 2026-12-05 → 2026-12-08 · Priority: medium → high');
  });
  it('who it was given to, by name; an unknown id never shows as an id', () => {
    expect(describeTaskEvent('update', { changes: ['assignedToId'], after: { assignedToId: 'emp-ann' } }, people)).toBe('Gave it to Ann');
    expect(describeTaskEvent('update', { changes: ['assignedToId'], after: { assignedToId: 'emp-x' } }, people)).toBe('Changed the responsible person');
    expect(describeTaskEvent('update', { changes: ['assigneeIds'], after: { assigneeIds: ['emp-nick', 'emp-ann'] } }, people)).toBe('People on the task: Nick, Ann');
  });
  it('notes, reasons, creation and approval', () => {
    expect(describeTaskEvent('update', { note: 'sent a reminder' })).toBe('Sent a reminder');
    expect(describeTaskEvent('update', { note: 'sent back for revision', reason: 'Photos missing' })).toBe('Sent back for revision: Photos missing');
    expect(describeTaskEvent('create', { via: 'management' })).toBe('Created the task');
    expect(describeTaskEvent('approve', null)).toBe('Approved the task');
    expect(describeTaskEvent('update', { changes: ['description'], before: {}, after: {} })).toBe('Edited the description');
  });
});

type Row = Record<string, any>;
function make(opts: { comments?: Row[]; mentionedCount?: number; logs?: Row[] } = {}) {
  const created: Row[] = [];
  const notified: { key: string; userId: string; type: string }[] = [];
  const task = {
    id: 't1', title: 'Call Mr. Lee', status: 'pending', priority: 'medium', assignedToId: 'emp-nick', assigneeIds: ['emp-nick'],
    createdById: 'u-boss', createdAt: at('2026-12-01T02:00:00Z'), assignedTo: { userId: 'u-nick', name: 'Nick' },
  };
  const prisma = {
    task: { findUnique: async () => task },
    taskComment: {
      findMany: async () => opts.comments ?? [],
      count: async () => opts.mentionedCount ?? 0,
      create: async (a: { data: Row }) => { created.push(a.data); return { id: 'c1', ...a.data, createdAt: new Date() }; },
    },
    // u-gone has left: named, but dropped
    user: { findMany: async (a: Row) => [{ id: 'u-boss', name: 'Nina' }, { id: 'u-nick', name: 'Nick' }, { id: 'u-ann', name: 'Ann' }].filter((u) => !a?.where?.id?.in || a.where.id.in.includes(u.id)) },
    employee: { findFirst: async () => null, findMany: async () => [{ id: 'emp-nick', userId: 'u-nick', name: 'Nick' }] },
    auditLog: { findMany: async () => opts.logs ?? [] },
  };
  const notify = { createInAppFor: async (key: string, userId: string, _t: string, _b: string, type: string) => { notified.push({ key, userId, type }); } };
  return { svc: new ManagementService(prisma as never, notify as never, {} as never), created, notified };
}
const MANAGER = { id: 'u-boss', name: 'Nina', role: 'manager', activeRole: 'manager' } as never;
const ANN = { id: 'u-ann', name: 'Ann', role: 'sales', activeRole: 'sales' } as never;

describe('naming people with @', () => {
  it('stores the real people named and asks each of them once, as being asked', async () => {
    const { svc, created, notified } = make();
    await svc.addComment(MANAGER, 't1', '@Ann can you check the price?', { mentions: ['u-ann', 'u-gone', 'u-ann'] });
    expect(created[0].mentionIds).toEqual(['u-ann']);
    expect(notified).toEqual([
      { key: 'task_mention', userId: 'u-ann', type: 'task_mention' },
      { key: 'task_nudge', userId: 'u-nick', type: 'task_comment' },
    ]);
  });

  it('NEGATIVE - naming yourself asks nobody', async () => {
    const { svc, created, notified } = make();
    await svc.addComment(MANAGER, 't1', 'note to self @Nina', { mentions: ['u-boss'] });
    expect(created[0].mentionIds).toEqual([]);
    expect(notified.some((n) => n.key === 'task_mention')).toBe(false);
  });

  it('refuses more than 20 people in one comment', async () => {
    const { svc } = make();
    await expect(svc.addComment(MANAGER, 't1', 'all', { mentions: Array.from({ length: 21 }, (_, i) => `u${i}`) })).rejects.toThrow(/at most 20/);
  });

  it('a reminder rings (task_remind); a comment does not', async () => {
    const { svc, notified } = make();
    await svc.remind(MANAGER, 't1', 'any news?');
    expect(notified).toEqual([{ key: 'task_nudge', userId: 'u-nick', type: 'task_remind' }]);
  });

  it('somebody named on a task may read it and answer; somebody not named may not', async () => {
    await expect(make({ mentionedCount: 1 }).svc.comments(ANN, 't1')).resolves.toEqual([]);
    await expect(make({ mentionedCount: 0 }).svc.comments(ANN, 't1')).rejects.toThrow(/do not have access/);
  });
});

describe('the history of a task', () => {
  it('oldest first, with who and when, and the creation when no log recorded it', async () => {
    const { svc } = make({
      logs: [
        { id: 'a1', userId: 'u-nick', action: 'update', createdAt: at('2026-12-02T03:00:00Z'), metadata: { changes: ['status'], before: { status: 'pending' }, after: { status: 'in_progress' } } },
        { id: 'a2', userId: 'u-boss', action: 'update', createdAt: at('2026-12-03T03:00:00Z'), metadata: { note: 'sent a reminder' } },
      ],
    });
    const rows = await svc.history(MANAGER, 't1');
    expect(rows.map((r) => [r.who, r.what])).toEqual([
      ['Nina', 'Created the task'],
      ['Nick', 'Status: Assigned → Working on it'],
      ['Nina', 'Sent a reminder'],
    ]);
    expect(rows[0].at).toEqual(at('2026-12-01T02:00:00Z'));
  });
});

describe('wired in', () => {
  it('the server: routes, the column, its migration and the notification switch', () => {
    const ctl = read('api', 'src', 'management', 'management.controller.ts');
    expect(ctl).toContain("@Get('tasks/:id/history')");
    expect(ctl).toContain("return this.svc.addComment(user, id, body?.body ?? '', { mentions: body?.mentions });");
    expect(read('api', 'prisma', 'schema.prisma')).toContain('mentionIds String[] @default([]) @map("mention_ids")');
    expect(read('api', 'src', 'prisma', 'prisma.service.ts')).toContain(`ALTER TABLE "task_comments" ADD COLUMN IF NOT EXISTS "mention_ids" TEXT[] NOT NULL DEFAULT '{}'`);
    expect(read('api', 'src', 'notification-gate', 'registry.ts')).toContain("key: 'task_mention'");
    const svc = read('api', 'src', 'management', 'management.service.ts');
    expect(svc).toContain('canEdit: canChangeTask(user, await this.actorOf(user), t as never),');
    expect(svc).toContain('customer: await this.customerOf(t),');
  });

  it('the task page shows the faces, the customer, edit and status, and the history', () => {
    const page = read('web', 'src', 'pages', 'management', 'TaskDetailPage.tsx');
    expect(page).toContain('<TaskPeopleBanner t={t} />');
    expect(page).toContain('<TaskCustomerPanel c={t.customer} />');
    expect(page).toContain('<TaskQuickControls t={t}');
    expect(page).toContain('<TaskHistory taskId={t.id} reloadKey={historyKey} />');
    const panels = read('web', 'src', 'components', 'task', 'TaskHubPanels.tsx');
    expect(panels).toContain("sx={{ width: 96, height: 96, fontSize: 32");
    expect(panels).toContain('await api.patch(`/tasks/${t.id}`, { status, ...(why ? { reason: why } : {}) });');
    expect(panels).toContain('Waiting for an answer from');
  });

  it('the conversation names people with @ and sends them', () => {
    // 2026-12-08: the task's conversation is the chat every record has
    expect(read('web', 'src', 'components', 'TaskComments.tsx')).toContain('<RecordChat type="task" id={taskId}');
    const c = read('web', 'src', 'components', 'RecordChat.tsx');
    expect(c).toContain('{ body, mentions: mentionsIn(body, picked)');
    expect(c).toContain("api.get<Person[]>('/users/options')");
  });

  it('a task given to you, a reminder or an @ rings like a phone until answered', () => {
    const t = read('web', 'src', 'components', 'NotificationToaster.tsx');
    // 2026-12-05: being put on a meeting rings too (meetings-agenda.spec); 2026-12-08: so does every comment;
    // 2027-01-02: a plan given to you, its time reminders, and the 09:00 ring (ring-hours.spec)
    expect(t).toContain("new Set(['record_chat', 'task_comment', 'task_assigned', 'task_remind', 'task_mention', 'meeting_tagged', 'plan_assigned', 'plan_remind', 'held_digest'])");
    expect(read('web', 'src', 'utils', 'ringTone.ts')).toContain('for (const f of [440, 480])');
    expect(t).toContain('live.set(key, ringLikeAPhone());');
    // a ringing card does not hide itself
    // ...and one outside ringing hours (quiet) makes no sound at all (2027-01-02)
    expect(t).toMatch(/if \(rings\) \{\s*live\.set\(key, ringLikeAPhone\(\)\);\s*\} else \{\s*if \(!quiet\) beep\(\);\s*setTimeout\(\(\) => remove\(key\), AUTO_HIDE_MS\);/);
  });

  it('every list that shows a task opens it', () => {
    const home = read('web', 'src', 'pages', 'HomePage.tsx');
    expect(read('web', 'src', 'components', 'home', 'OverdueTasksWidget.tsx')).toContain('navigate(`/management/tasks/${t.id}`)');
    expect(home).toContain('onClick={() => openPending(p)}');
    expect(home).toContain('onClick={() => showPerson(r)}');
    expect(read('api', 'src', 'home', 'home.service.ts')).toContain('link: x.link ?? null, type: x.type }));');
    expect(read('web', 'src', 'pages', 'TasksPage.tsx')).toContain('<Link component={RouterLink} to={managementPath(tk.id)} underline="hover"');
  });
});
