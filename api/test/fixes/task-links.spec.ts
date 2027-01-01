import { readFileSync } from 'fs';
import { join } from 'path';
import { onAnyTaskWhere, onTaskWhere, peopleOnTask, taskMatrixType } from '../../src/task/task-people.rules';
import { MAX_REPEATS, bangkokTime, describeRepeat, normaliseTime, repeatDates } from '../../src/task/task-repeat.rules';
import { ManagementService } from '../../src/management/management.service';
import { TaskService } from '../../src/task/task.service';

/**
 * Tasks and where they show (owner, 2026-12-05):
 *   - "when we assign task it needs to show in seller calendar schedule and agency matrix as well"
 *   - "add option to add task under agency name ... assign few people in the same task and see
 *     their face"
 *   - "add option to mark as recurring task" - every day, every week or chosen days, with a time
 *   - "add option to clear overdue tasks, select and clear some"
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const read = (...p: string[]) => readFileSync(repo(...p), 'utf8');

describe('a task is everybody\'s on it', () => {
  it('asks for the lead OR anybody on it', () => {
    expect(onTaskWhere('e1')).toEqual({ OR: [{ assignedToId: 'e1' }, { assigneeIds: { has: 'e1' } }] });
    expect(onAnyTaskWhere(['e1', 'e2'])).toEqual({ OR: [{ assignedToId: { in: ['e1', 'e2'] } }, { assigneeIds: { hasSome: ['e1', 'e2'] } }] });
  });
  it('lists each person once, lead first, and only those asked about', () => {
    expect(peopleOnTask({ assignedToId: 'lead', assigneeIds: ['lead', 'b', 'c', 'b'] })).toEqual(['lead', 'b', 'c']);
    expect(peopleOnTask({ assignedToId: 'lead', assigneeIds: [] })).toEqual(['lead']);
    expect(peopleOnTask({ assignedToId: 'lead', assigneeIds: ['lead', 'b'] }, new Set(['b', 'x']))).toEqual(['b']);
  });
  it('the calendar, month view, Sale Plan, Home and insights ask that way', () => {
    const s = read('api', 'src', 'scheduling', 'scheduling.service.ts');
    expect(s.match(/\.\.\.\(employeeId \? onTaskWhere\(employeeId\) : \{\}\)/g) ?? []).toHaveLength(2);
    expect(s).toContain('where: { dueDate: { gte, lt }, AND: [seenTasks], ...onAnyTaskWhere(empIds) },');
    expect(s).toContain('for (const who of peopleOnTask(tk, staffSet)) {');
    expect(s).not.toMatch(/task\.findMany\(\{\s*where: \{ dueDate: \{ gte, lt \}, assignedToId/);
    const h = read('api', 'src', 'home', 'home.service.ts');
    expect(h).toContain('where: { AND: [onTaskWhere(emp.id), overdueTaskWhere(today)] },');
    expect(read('api', 'src', 'insights', 'insights.service.ts')).toContain('where: { ...onTaskWhere(employeeId), AND: [seenTasks], status:');
  });
});

describe('a task under an agency is on the Agency Matrix', () => {
  it('as the letter its type is', () => {
    expect(taskMatrixType('call', false)).toBe('call');
    expect(taskMatrixType('Visit', false)).toBe('plan');
    expect(taskMatrixType('visit', true)).toBe('visit');
    expect(taskMatrixType('visit us', false)).toBe('visit_us');
    expect(taskMatrixType('customer', false)).toBe('bring_customer');
    expect(taskMatrixType('orientation', false)).toBe('event');
    expect(taskMatrixType('follow_up_agency', false)).toBe('other');
    expect(taskMatrixType(null, false)).toBe('other');
  });
  it('for everybody on it, on its due date, with its agency row, opening the task', () => {
    const m = read('api', 'src', 'agency-matrix', 'agency-matrix.service.ts');
    expect(m).toContain("where: { ...onTaskWhere(employeeId), AND: [seenTasks], agencyId: { not: null }, dueDate: { gte: from, lte: to }, status: { not: 'cancelled' } },");
    // the cells are built by cellsFor (shared with the history search); the grid adds the task's agency row
    expect(m).toContain('if (tk.agency) taskAgencies.push(tk.agency);');
    expect(m).toContain('for (const ag of taskAgencies) if (!listed.has(ag.id) && !toFollow.has(ag.id)) toFollow.set(ag.id, ag);');
    expect(m).toContain('id: `tk:${tk.id}`');
    const p = read('web', 'src', 'pages', 'AgencyMatrixPage.tsx');
    expect(p).toContain('nav(`/management/tasks/${mk.taskId}`);');
  });
});

describe('a task that repeats', () => {
  it('every day, every week, or on the days chosen, up to the last day', () => {
    expect(repeatDates('2026-12-07', { freq: 'daily', until: '2026-12-10' })).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']);
    expect(repeatDates('2026-12-07', { freq: 'weekly', until: '2026-12-28' })).toEqual(['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
    // Mon 7 Dec: Mon, Wed, Fri for a week
    expect(repeatDates('2026-12-07', { freq: 'days', days: [1, 3, 5], until: '2026-12-13' })).toEqual(['2026-12-07', '2026-12-09', '2026-12-11']);
    // the first day itself is skipped when it is not one of the days
    expect(repeatDates('2026-12-08', { freq: 'days', days: [1], until: '2026-12-15' })).toEqual(['2026-12-14']);
  });
  it('NEGATIVE - a rule that cannot be meant is refused with a plain reason', () => {
    expect(() => repeatDates('2026-12-07', { freq: 'daily', until: '' })).toThrow(/until when/);
    expect(() => repeatDates('2026-12-07', { freq: 'daily', until: '2026-12-01' })).toThrow(/before the first/);
    expect(() => repeatDates('2026-12-07', { freq: 'days', days: [], until: '2026-12-31' })).toThrow(/at least one day/);
    expect(() => repeatDates('2026-01-01', { freq: 'daily', until: '2027-12-31' })).toThrow(new RegExp(`more than ${MAX_REPEATS}`));
  });
  it('the time of day, in Bangkok', () => {
    expect(normaliseTime('9:05')).toBe('09:05');
    expect(normaliseTime('0930')).toBe('09:30');
    expect(normaliseTime('24:00')).toBeNull();
    expect(normaliseTime('noon')).toBeNull();
    expect(bangkokTime(new Date('2026-12-05T02:30:00Z'))).toBe('09:30');
    expect(describeRepeat({ freq: 'days', days: [5, 1], until: '2026-12-31' }, 8)).toBe('every Mon, Fri until 2026-12-31, 8 times');
  });
});

describe('the Management wizard makes one task per day, with the time', () => {
  function make() {
    const created: any[] = [];
    const many: any[] = [];
    const notified: string[] = [];
    const prisma = {
      employee: {
        findMany: async () => [{ id: 'emp-nick', name: 'Nick', userId: 'u-nick' }],
        findFirst: async () => ({ name: 'Nina' }),
      },
      task: {
        create: async (a: any) => { created.push(a.data); return { id: 't1', createdAt: new Date(), ...a.data }; },
        createMany: async (a: any) => { many.push(...a.data); return { count: a.data.length }; },
      },
    };
    const notify = { createInAppFor: async (_k: string, uid: string) => { notified.push(uid); } };
    return { svc: new ManagementService(prisma as never, notify as never, {} as never), created, many, notified };
  }
  const MANAGER = { id: 'u-boss', role: 'manager', activeRole: 'manager' } as never;

  it('Mon, Wed, Fri for two weeks at 9:30: six tasks, the first created and told about once', async () => {
    const { svc, created, many, notified } = make();
    await svc.assign(MANAGER, {
      category: 'general', title: 'Morning call round', assignedToId: 'emp-nick', dueDate: '2026-12-07', dueTime: '9:30',
      repeat: { freq: 'days', days: [1, 3, 5], until: '2026-12-18' },
    });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ dueTime: '09:30', isRecurring: true, recurringFreq: 'days:1,3,5' });
    expect(created[0].dueDate.toISOString().slice(0, 10)).toBe('2026-12-07');
    expect(many.map((d) => d.dueDate.toISOString().slice(0, 10))).toEqual(['2026-12-09', '2026-12-11', '2026-12-14', '2026-12-16', '2026-12-18']);
    expect(notified).toEqual(['u-nick']);
  });

  it('NEGATIVE - a broken rule or time writes nothing', async () => {
    const a = make();
    await expect(a.svc.assign(MANAGER, { category: 'general', title: 'x', assignedToId: 'emp-nick', dueDate: '2026-12-07', repeat: { freq: 'daily', until: '2026-12-01' } }))
      .rejects.toThrow(/before the first/);
    await expect(a.svc.assign(MANAGER, { category: 'general', title: 'x', assignedToId: 'emp-nick', dueTime: '25:00' })).rejects.toThrow(/time of day/);
    expect(a.created).toHaveLength(0);
  });
});

describe('at the time set on a task, everybody on it is rung, once', () => {
  function make(due: any[]) {
    const claimed: string[] = [];
    const rung: { userId: string; type: string }[] = [];
    let where: any = null;
    const prisma = {
      task: {
        findMany: async (a: any) => { where = a.where; return due; },
        updateMany: async (a: any) => { if (claimed.includes(a.where.id)) return { count: 0 }; claimed.push(a.where.id); return { count: 1 }; },
      },
      employee: { findMany: async () => [{ userId: 'u-nick' }, { userId: 'u-ann' }, { userId: null }] },
    };
    const notif = { createInAppFor: async (_k: string, userId: string, _t: string, _b: string, type: string) => { rung.push({ userId, type }); } };
    const svc = new TaskService(prisma as never, {} as never, {} as never, {} as never, {} as never, notif as never, {} as never);
    return { svc, claimed, rung, where: () => where };
  }

  it('asks for today\'s open tasks whose time has come and that were not rung, then rings their people', async () => {
    const t = make([{ id: 't1', title: 'Call Mr. Lee', dueTime: '09:30', assignedToId: 'emp-nick', assigneeIds: ['emp-nick', 'emp-ann'] }]);
    const n = await t.svc.ringTasksAtTheirTime(new Date('2026-12-05T02:31:00Z')); // 09:31 Bangkok
    expect(n).toBe(1);
    expect(t.where()).toMatchObject({ dueTime: { not: null, lte: '09:31' }, timeRemindedAt: null, status: { notIn: ['done', 'cancelled'] } });
    expect(t.where().dueDate.toISOString()).toBe('2026-12-05T00:00:00.000Z');
    expect(t.rung).toEqual([{ userId: 'u-nick', type: 'task_remind' }, { userId: 'u-ann', type: 'task_remind' }]);
  });

  it('NEGATIVE - a task another run already claimed is not rung again', async () => {
    const t = make([{ id: 't1', title: 'x', dueTime: '09:00', assignedToId: 'e', assigneeIds: [] }]);
    t.claimed.push('t1');
    await t.svc.ringTasksAtTheirTime(new Date('2026-12-05T02:31:00Z'));
    expect(t.rung).toEqual([]);
  });

  it('wired: the column, its migration, the switch, the job, edits reset it, and it is in the history', () => {
    expect(read('api', 'prisma', 'schema.prisma')).toContain('dueTime            String?      @map("due_time")');
    const boot = read('api', 'src', 'prisma', 'prisma.service.ts');
    expect(boot).toContain('ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "due_time" TEXT');
    expect(boot).toContain('ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "time_reminded_at" TIMESTAMP(3)');
    expect(read('api', 'src', 'notification-gate', 'registry.ts')).toContain("key: 'task_time_reminder'");
    const svc = read('api', 'src', 'task', 'task.service.ts');
    expect(svc).toContain("@Cron('*/5 7-21 * * *', { timeZone: 'Asia/Bangkok' })");
    expect(svc).toContain('data.timeRemindedAt = null;');
    expect(svc).toContain("dueTime: dto.dueTime !== undefined ? (dto.dueTime || null) : undefined,");
  });
});

describe('on screen', () => {
  it('the add-task dialog: an agency, several people with faces, a time, and repeats', () => {
    const d = read('web', 'src', 'components', 'AddTaskDialog.tsx');
    expect(d).toContain("api.get<{ items: AgencyOption[] }>('/agencies/picker')");
    expect(d).toContain('...(others.length ? { assigneeIds: people.map((p) => p.id) } : {}),');
    expect(d).toContain("avatar={<Avatar src={photos.byEmployee[o.id]}>{initials(o.name)}</Avatar>}");
    expect(d).toContain('...(repeat ? { isRecurring: true, recurringFreq: repeat, recurringUntil: until } : {}),');
    expect(d).toContain('...(dueTime ? { dueTime } : {}),');
  });
  it('the Management wizard: once, every day, every week or chosen days, until, and a time', () => {
    const w = read('web', 'src', 'pages', 'management', 'AssignTaskWizard.tsx');
    expect(w).toContain("repeat: repeat ? { freq: repeat, until: repeatUntil, ...(repeat === 'days' ? { days: repeatDays } : {}) } : undefined,");
    expect(w).toContain("[['', 'Once'], ['daily', 'Every day'], ['weekly', 'Every week'], ['days', 'Choose days']]");
    expect(w).toContain('(step === 3 && !!repeatWhy)');
  });
  it('Home\'s overdue tasks can be ticked and closed or cancelled with a reason', () => {
    const o = read('web', 'src', 'components', 'home', 'OverdueTasksWidget.tsx');
    expect(o).toContain("'/tasks/bulk-status', { ids, status, ...(why ? { reason: why } : {}), ...(completion ? { completion } : {}) },");
    // Done carries the completion report, one for every ticked task (owner, 2026-12-24)
    expect(o).toContain("save={(c) => clear('done', undefined, c, completing ?? [])}");
    expect(o).toContain("onClick={() => (selecting ? toggle(t.id) : navigate(`/management/tasks/${t.id}`))}");
    expect(read('web', 'src', 'pages', 'HomePage.tsx')).toContain('<OverdueTasksWidget items={overdue} onChanged={loadOverdue} ago={relTime} />');
  });
});
