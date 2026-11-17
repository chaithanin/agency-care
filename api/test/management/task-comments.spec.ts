import { readFileSync } from 'fs';
import { join } from 'path';
import { ManagementService } from '../../src/management/management.service';

/**
 * Talking about a task, and nudging the person it belongs to (owner, 2026-11-17: "allow me to
 * communicate with seler on his task and send reminder to him").
 *
 * A task could be assigned, started, submitted, approved and sent back, and at no point could the
 * two people involved say anything to each other about it. The only words a task carried were a
 * rejection reason and one `report.managerComment`.
 *
 * The reminder is written INTO the thread rather than only sent. A nudge nobody can see afterwards
 * gets sent again by the next person who wonders, and the assignee has no way to show they already
 * answered it.
 */

type Row = Record<string, any>;

function make(opts: { task?: Row | null; existing?: Row[] } = {}) {
  const created: Row[] = [];
  const notified: { key: string; userId: string; title: string }[] = [];
  const task = opts.task === undefined
    ? { id: 't1', title: 'Sales follow-up', status: 'pending', assignedToId: 'emp-nick', assigneeIds: ['emp-nick'], createdById: 'u-boss', assignedTo: { userId: 'u-nick', name: 'Nick' } }
    : opts.task;
  const prisma = {
    task: { findUnique: async () => task },
    taskComment: {
      findMany: async (args: Row) => (args?.select?.authorId ? (opts.existing ?? []) : (opts.existing ?? [])),
      create: async (args: { data: Row }) => { created.push(args.data); return { id: 'c1', ...args.data, createdAt: new Date() }; },
    },
    user: { findMany: async () => [{ id: 'u-boss', name: 'Nina' }, { id: 'u-nick', name: 'Nick' }] },
    employee: { findFirst: async () => ({ id: 'emp-boss' }) },
  };
  const notify = {
    createInAppFor: async (key: string, userId: string, title: string) => { notified.push({ key, userId, title }); },
  };
  const svc = new ManagementService(prisma as never, notify as never, {} as never);
  return { svc, created, notified };
}

const MANAGER = { id: 'u-boss', name: 'Nina', role: 'manager', activeRole: 'manager' } as never;
const OUTSIDER = { id: 'u-stranger', name: 'Stranger', role: 'sales', activeRole: 'sales' } as never;

describe('saying something on a task', () => {
  it('stores what was typed, trimmed', async () => {
    const { svc, created } = make();
    await svc.addComment(MANAGER, 't1', '  any update on this?  ');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ taskId: 't1', authorId: 'u-boss', body: 'any update on this?', reminder: false });
  });

  it('refuses an empty one rather than posting a blank line', async () => {
    const { svc, created } = make();
    await expect(svc.addComment(MANAGER, 't1', '   ')).rejects.toThrow(/write something/i);
    expect(created).toHaveLength(0);
  });

  it('refuses one that is absurdly long', async () => {
    const { svc } = make();
    await expect(svc.addComment(MANAGER, 't1', 'x'.repeat(4001))).rejects.toThrow(/too long/i);
  });

  it('a task that does not exist is not found', async () => {
    const { svc } = make({ task: null });
    await expect(svc.addComment(MANAGER, 'gone', 'hello')).rejects.toThrow(/not found/i);
  });
});

describe('who is told', () => {
  it('the assignee, when a manager writes', async () => {
    const { svc, notified } = make();
    await svc.addComment(MANAGER, 't1', 'any update?');
    expect(notified.map((n) => n.userId)).toEqual(['u-nick']);
  });

  it('never the author about their own words', async () => {
    // The assignee replying to their own thread must not be notified about themselves.
    const { svc, notified } = make({
      task: { id: 't1', title: 'x', status: 'pending', assignedToId: 'emp-nick', assigneeIds: ['emp-nick'], createdById: 'u-boss', assignedTo: { userId: 'u-nick', name: 'Nick' } },
      existing: [{ authorId: 'u-nick' }],
    });
    await svc.addComment({ id: 'u-nick', name: 'Nick', role: 'manager', activeRole: 'manager' } as never, 't1', 'done tomorrow');
    expect(notified.map((n) => n.userId)).not.toContain('u-nick');
  });

  it('everybody already in the thread, not only the assignee', async () => {
    // A manager who asked a question yesterday wants the answer. Without this they would have to
    // keep reopening the page to find it.
    const { svc, notified } = make({ existing: [{ authorId: 'u-boss' }, { authorId: 'u-other' }] });
    await svc.addComment({ id: 'u-third', name: 'Third', role: 'manager', activeRole: 'manager' } as never, 't1', 'me too');
    expect(new Set(notified.map((n) => n.userId))).toEqual(new Set(['u-boss', 'u-other', 'u-nick']));
  });

  it('and nobody twice when the assignee has already spoken', async () => {
    const { svc, notified } = make({ existing: [{ authorId: 'u-nick' }] });
    await svc.addComment(MANAGER, 't1', 'ping');
    expect(notified).toHaveLength(1);
    expect(notified[0].userId).toBe('u-nick');
  });

  it('through a switch of its own, so a nudge can be turned off without losing assignments', async () => {
    const { svc, notified } = make();
    await svc.addComment(MANAGER, 't1', 'hello');
    expect(notified[0].key).toBe('task_nudge');
    // Control: it is NOT reusing the flow key, which carries "assigned to you" and must stay on.
    expect(notified[0].key).not.toBe('management_task_flow');
  });
});

describe('reminding', () => {
  it('writes a line in the thread, marked as a reminder', async () => {
    const { svc, created } = make();
    await svc.remind(MANAGER, 't1', 'please update');
    expect(created[0]).toMatchObject({ body: 'please update', reminder: true });
  });

  it('says something sensible when nothing was typed', async () => {
    const { svc, created } = make();
    await svc.remind(MANAGER, 't1');
    expect(created[0].body).toBe('Please update this task.');
    expect(created[0].reminder).toBe(true);
  });

  it('refuses a task that is already closed', async () => {
    // There is nothing left to ask for, and the notification would read as a mistake.
    for (const status of ['done', 'cancelled']) {
      const { svc, created } = make({ task: { id: 't1', title: 'x', status, assignedToId: 'emp-nick', assigneeIds: ['emp-nick'], createdById: 'u-boss', assignedTo: { userId: 'u-nick' } } });
      await expect(svc.remind(MANAGER, 't1')).rejects.toThrow(/already closed/i);
      expect(created).toHaveLength(0);
    }
  });

  it('and still notifies, so the nudge actually arrives', async () => {
    const { svc, notified } = make();
    await svc.remind(MANAGER, 't1');
    expect(notified).toHaveLength(1);
    expect(notified[0].title).toMatch(/reminder/i);
  });
});

describe('who may read the thread', () => {
  it('somebody with no access to the task is refused', async () => {
    // One rule about who may see a task, not a second one about who may see what is said on it.
    const { svc } = make();
    await expect(svc.comments(OUTSIDER, 't1')).rejects.toThrow(/access/i);
    await expect(svc.addComment(OUTSIDER, 't1', 'hello')).rejects.toThrow(/access/i);
  });
});

describe('the agency tab opens the task that was clicked', () => {
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  const TAB = WEB('components', 'agency', 'AgencyTasksTab.tsx');

  it('navigates to that task, not to the list of every task in the company', () => {
    expect(TAB).toContain('navigate(`/management/tasks/${taskId}`)');
    // Paired negative: the old handler threw the id away.
    expect(TAB).not.toContain("navigate('/tasks')");
  });

  it('the row passes its own id up', () => {
    // Without this the handler would compile and still open whichever task the closure captured.
    expect(TAB).toContain('onClick={() => onOpen(t.id)}');
    expect(TAB).toContain('onOpen: (taskId: string) => void;');
  });

  it('says what the task is, who it is about and when it was raised', () => {
    for (const header of ['What to do', 'About', 'Due', 'Raised', 'Status', 'Owner']) {
      expect(TAB).toContain(`<TableCell>${header}</TableCell>`);
    }
    expect(TAB).toContain('{t.description}');
    expect(TAB).toContain('{t.customerName}');
  });

  it('does not invent a time of day a task does not have', () => {
    // `dueDate` is a date-only column. The only clock on a task is when it was raised.
    expect(TAB).toContain('formatDateTime(t.createdAt)');
    expect(TAB).toContain('formatDate(t.dueDate)');
  });
});
