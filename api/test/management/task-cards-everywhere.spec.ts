import { readFileSync } from 'fs';
import { join } from 'path';
import { isAttachManager, onTaskForFiles } from '../../src/attachments/attachments.rules';
import { ManagementController } from '../../src/management/management.controller';
import { StaffTasksController } from '../../src/management/staff-tasks.controller';
import { filesManagerOf, mayAttach } from '../../src/management/task-quick.rules';

/**
 * Task cards on every Management page (owner, 2026-12-15, item 28): quick Done, Comment and Attach,
 * from the board's one component (TaskQuick) and its rules, so only somebody who may close or write
 * on a task is offered to.
 */
const web = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8').replace(/\r\n/g, '\n');
const api = (...p: string[]) => readFileSync(join(__dirname, '../../src', ...p), 'utf8').replace(/\r\n/g, '\n');

describe('Attach: the files of the task decide, one rule for the button and the upload', () => {
  const TASK = { assignedToId: 'e-ann', assigneeIds: ['e-ann', 'e-ben'], createdById: 'u-cat' };

  it('the people on it by employee id, whoever made it by user id, nobody else', () => {
    expect([
      onTaskForFiles({ employeeId: 'e-ann' }, TASK), onTaskForFiles({ employeeId: 'e-ben' }, TASK),
      onTaskForFiles({ userId: 'u-cat' }, TASK), onTaskForFiles({ userId: 'u-dan', employeeId: 'e-dan' }, TASK),
    ]).toEqual([true, true, true, false]);
    // an empty id is nobody, not a match with an empty column
    expect([onTaskForFiles({}, { assignedToId: null, createdById: null }), onTaskForFiles({ userId: '' }, { createdById: '' })]).toEqual([false, false]);
  });

  it('management and closers by either role, as the attachments themselves let them in', () => {
    expect(['manager', 'super_admin', 'admin', 'closer'].every(isAttachManager)).toBe(true);
    expect([filesManagerOf({ role: 'sales', activeRole: 'closer' }), filesManagerOf({ role: 'closer', activeRole: 'sales' }), filesManagerOf({ role: 'sales' })]).toEqual([true, true, false]);
    expect(mayAttach(TASK, { manager: false, employeeId: 'e-dan', userId: 'u-dan', filesManager: true })).toBe(true);
    expect(mayAttach(TASK, { manager: false, employeeId: 'e-dan', userId: 'u-dan' })).toBe(false);
    expect(mayAttach(TASK, { manager: false, employeeId: null, userId: 'u-cat' })).toBe(true);
  });

  it('the upload asks the same rule', () => {
    expect(api('attachments', 'attachments.service.ts')).toContain("if (!onTaskForFiles(actor, task)) throw new ForbiddenException('This task is not yours');");
  });
});

describe('the lists that had no buttons get them from the board', () => {
  const user = { id: 'u-boss', role: 'manager' } as never;
  const board = { quickFor: jest.fn(async (_u: unknown, rows: { id: string }[]) => rows.map((r) => ({ ...r, quick: ['done'], canComment: true, canAttach: true }))) };
  const extras = { add: async <R>(rows: R[]) => rows };

  it("Home's urgent tasks and My task plan", async () => {
    const svc = { dashboard: async () => ({ total: 1, urgent: [{ id: 't1' }] }), myTasks: async () => [{ id: 't2' }] };
    const c = new ManagementController(svc as never, extras as never, board as never);
    expect(await c.dashboard(user)).toEqual({ total: 1, urgent: [{ id: 't1', quick: ['done'], canComment: true, canAttach: true }] });
    expect(await c.myTasks(user)).toEqual([{ id: 't2', quick: ['done'], canComment: true, canAttach: true }]);
    expect(board.quickFor).toHaveBeenCalledWith(user, [{ id: 't1' }]);
  });

  it('one task carries its buttons too, for the Update box any list opens (owner, 2026-12-30)', async () => {
    const svc = { get: async () => ({ id: 't9', title: 'Call customer: Mr. Tong', status: 'pending' }) };
    const extrasWithDates = { add: async <R>(rows: R[]) => rows.map((r) => ({ ...r, firstDue: '2026-12-11', lastWritten: null })) };
    const c = new ManagementController(svc as never, extrasWithDates as never, board as never);
    expect(await c.get(user, 't9')).toEqual({
      id: 't9', title: 'Call customer: Mr. Tong', status: 'pending', quick: ['done'], canComment: true, canAttach: true,
      firstDue: '2026-12-11', lastWritten: null,
    });
    expect(board.quickFor).toHaveBeenCalledWith(user, [{ id: 't9', title: 'Call customer: Mr. Tong', status: 'pending' }]);
  });

  it('NEGATIVE: a task the board cannot read keeps no buttons, and the read still answers', async () => {
    const svc = { get: async () => ({ id: 't10', title: 'Private', status: 'pending' }) };
    const none = { quickFor: async () => [] };
    const c = new ManagementController(svc as never, extras as never, none as never);
    const got = await c.get(user, 't10') as Record<string, unknown>;
    expect(got.id).toBe('t10');
    expect(got.quick).toBeUndefined();
    expect(got.canComment).toBeUndefined();
  });

  it("Sellers' tasks: the same rows, the same total", async () => {
    const svc = { list: async () => ({ total: 7, rows: [{ id: 't3' }] }) };
    const c = new StaffTasksController(svc as never, board as never);
    expect(await c.list(user, {} as never)).toEqual({ total: 7, rows: [{ id: 't3', quick: ['done'], canComment: true, canAttach: true }] });
  });

  it('the search on Home is the board list, with the scope that decides the buttons', () => {
    expect(api('management', 'task-board.service.ts')).toContain('rows: await this.rows(hits.slice(0, take), scope, user)');
  });
});

describe('TaskQuick on the card of every Management page', () => {
  it('every list of task cards carries it, and reloads after a press', () => {
    for (const [file, call] of [
      ['MyTasksPage.tsx', '<TaskQuick t={t} onChanged={load} />'],
      ['ManagementDashboard.tsx', '<TaskQuick t={t} onChanged={load} />'],
      ['MgmtResults.tsx', '<TaskQuick t={t} onChanged={() => setAgain((n) => n + 1)} />'],
      ['StaffTasks.tsx', '<TaskQuick t={x} onChanged={() => setReload((n) => n + 1)} />'],
      ['TaskBoardViews.tsx', '<TaskQuick t={t} onChanged={retry} />'],
      ['TaskPipeline.tsx', '<TaskQuick t={t} onChanged={onChanged} />'],
    ]) expect([file, web('pages', 'management', file).includes(call)]).toEqual([file, true]);
    expect(web('pages', 'management', 'TaskBoardViews.tsx')).toContain('<TaskPipeline columns={data.columns} query={query} focus={data.focus ?? picked} onChanged={retry}');
  });

  it("Attach is the task's own Files block, offered only where the server said yes", () => {
    const quick = web('pages', 'management', 'TaskQuick.tsx');
    expect(quick).toContain('const canAttach = t.canAttach === true;');
    expect(quick).toContain('if (!moves.length && !canComment && !canAttach) return null;');
    expect(quick).toContain('<Attachments entity="task" id={t.id} label="Files" onChanged={() => setFiled(true)} />');
    expect(web('pages', 'management', 'mgmt.ts')).toContain('canAttach?: boolean;');
  });
});
