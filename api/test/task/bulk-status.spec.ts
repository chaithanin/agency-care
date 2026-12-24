import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException, ForbiddenException, InternalServerErrorException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { TaskService } from '../../src/task/task.service';
import { TaskController } from '../../src/task/task.controller';
import { BULK_TASK_MAX, BulkTaskStatusDto } from '../../src/task/dto/task.dto';
import { ROLES_KEY } from '../../src/auth/guards';

/**
 * Tasks & Reminders: close or cancel several tasks at once.
 *
 * Requested 2026-12-03: "ปิด / ยกเลิก task ทีละหลายรายการในหน้า Tasks & Reminders". The page held
 * about 800 open tasks and each one could only be closed with its own button.
 *
 * The design decision these tests hold: the bulk route is NOT a second, faster copy of the rules.
 * Each task goes through `update()` - the PATCH /tasks/:id path - one after another, so who may
 * change it, which moves are open, the cancel reason, a linked request moving, the audit entry and
 * the follow-ups are exactly what its own button does.
 *
 * What these tests prove:
 *  - every id goes through update() with the right body, in order, once (duplicates dropped);
 *  - a refusal does not stop the rest, and the answer lists it with the rule's own words - but an
 *    unexpected server error is not shown to the person as text;
 *  - the negative cases, all refused BEFORE anything is written: no ids, too many ids, a status
 *    other than Done / Cancelled, cancelling without a reason;
 *  - the DTO enforces the same limits at the door;
 *  - the route has no role list of its own, and the page uses the server's own move list.
 */

type Upd = { id: string; dto: Record<string, unknown> };
function service(refuse: Record<string, Error> = {}) {
  const calls: Upd[] = [];
  const svc = Object.create(TaskService.prototype) as TaskService & Record<string, any>;
  svc.update = jest.fn(async (_user: unknown, id: string, dto: Record<string, unknown>) => {
    calls.push({ id, dto });
    if (refuse[id]) throw refuse[id];
    return { id };
  });
  svc.prisma = {
    task: {
      findMany: jest.fn(async ({ where }: any) => where.id.in.map((id: string) => ({ id, title: `Task ${id}` }))),
    },
  };
  return { svc, calls };
}
const user = { id: 'u1', role: 'manager' } as never;

describe('each task goes through the single-task path', () => {
  it('Done: every id, in order, once - with nothing but the status', async () => {
    const { svc, calls } = service();
    const r = await svc.bulkStatus(user, { ids: ['a', 'b', 'a', 'c'], status: 'done' });
    expect(calls).toEqual([
      { id: 'a', dto: { status: 'done' } },
      { id: 'b', dto: { status: 'done' } },
      { id: 'c', dto: { status: 'done' } },
    ]);
    expect(r).toEqual({ status: 'done', asked: 3, changed: 3, refused: [] });
  });

  it('Cancelled: the one reason goes to every task, trimmed', async () => {
    const { svc, calls } = service();
    await svc.bulkStatus(user, { ids: ['a', 'b'], status: 'cancelled', reason: '  old backlog  ' });
    expect(calls.map((c) => c.dto)).toEqual([
      { status: 'cancelled', reason: 'old backlog' },
      { status: 'cancelled', reason: 'old backlog' },
    ]);
  });

  it('a refused task does not stop the rest, and says why in the rule\'s own words', async () => {
    const { svc, calls } = service({
      b: new ForbiddenException('You can change a task only if you are on it, created it, or manage it'),
      c: new BadRequestException('This task is closed by its approval'),
    });
    const r = await svc.bulkStatus(user, { ids: ['a', 'b', 'c', 'd'], status: 'done' });
    expect(calls.map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(r.changed).toBe(2);
    expect(r.refused).toEqual([
      { id: 'b', title: 'Task b', reason: 'You can change a task only if you are on it, created it, or manage it' },
      { id: 'c', title: 'Task c', reason: 'This task is closed by its approval' },
    ]);
  });

  it('NEGATIVE - an unexpected server error is reported without its internals', async () => {
    const { svc } = service({ a: new InternalServerErrorException('relation "x" does not exist') });
    const r = await svc.bulkStatus(user, { ids: ['a'], status: 'done' });
    expect(r.refused[0].reason).toBe('Could not change this task');
    // and a plain Error (no HTTP status) is treated the same way
    const second = service({ a: new Error('socket hang up') });
    expect((await second.svc.bulkStatus(user, { ids: ['a'], status: 'done' })).refused[0].reason).toBe('Could not change this task');
  });

  it('titles are looked up only when something was refused', async () => {
    const { svc } = service();
    await svc.bulkStatus(user, { ids: ['a'], status: 'done' });
    expect(svc.prisma.task.findMany).not.toHaveBeenCalled();
  });
});

describe('refused before anything is written', () => {
  const cases: [string, { ids: string[]; status: any; reason?: string }][] = [
    ['no ids', { ids: [], status: 'done' }],
    ['only blank ids', { ids: ['', '  '], status: 'done' }],
    [`more than ${BULK_TASK_MAX}`, { ids: Array.from({ length: BULK_TASK_MAX + 1 }, (_, i) => `t${i}`), status: 'done' }],
    ['a status other than Done / Cancelled', { ids: ['a'], status: 'pending' }],
    ['cancelling with no reason', { ids: ['a'], status: 'cancelled' }],
    ['cancelling with a blank reason', { ids: ['a'], status: 'cancelled', reason: '   ' }],
  ];
  for (const [name, dto] of cases) {
    it(`NEGATIVE - ${name}`, async () => {
      const { svc, calls } = service();
      await expect(svc.bulkStatus(user, dto)).rejects.toBeInstanceOf(BadRequestException);
      expect(calls).toHaveLength(0);
    });
  }

  it(`CONTROL - exactly ${BULK_TASK_MAX} is allowed`, async () => {
    const { svc, calls } = service();
    await svc.bulkStatus(user, { ids: Array.from({ length: BULK_TASK_MAX }, (_, i) => `t${i}`), status: 'done' });
    expect(calls).toHaveLength(BULK_TASK_MAX);
  });
});

describe('the DTO enforces the same limits at the door', () => {
  const errors = (body: unknown) => validateSync(plainToInstance(BulkTaskStatusDto, body)).map((e) => e.property);
  it('a valid body passes', () => {
    expect(errors({ ids: ['a'], status: 'done' })).toEqual([]);
    expect(errors({ ids: ['a'], status: 'cancelled', reason: 'x' })).toEqual([]);
  });
  it('NEGATIVE - empty, too many, not strings, a wrong status, a long reason', () => {
    expect(errors({ ids: [], status: 'done' })).toContain('ids');
    expect(errors({ ids: Array.from({ length: BULK_TASK_MAX + 1 }, (_, i) => `t${i}`), status: 'done' })).toContain('ids');
    expect(errors({ ids: [1, 2], status: 'done' })).toContain('ids');
    expect(errors({ ids: ['a'], status: 'pending' })).toContain('status');
    expect(errors({ ids: ['a'], status: 'cancelled', reason: 'x'.repeat(501) })).toContain('reason');
  });
});

describe('the route and the page', () => {
  it('POST /tasks/bulk-status, with no role list of its own - each task is judged by its own rule', () => {
    const proto = TaskController.prototype as any;
    expect(Reflect.getMetadata('path', proto.bulkStatus)).toBe('bulk-status');
    expect(Reflect.getMetadata(ROLES_KEY, proto.bulkStatus)).toBeUndefined();
    expect(Reflect.getMetadata(ROLES_KEY, TaskController)).toBeUndefined();
  });

  const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/(?<!:)\/\/.*$/gm, '');
  const PAGE = strip(readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'TasksPage.tsx'), 'utf8'));

  it('CONTROL - comments were stripped and real code survived', () => {
    expect(PAGE).toContain('export default function TasksPage');
    expect(PAGE).not.toContain('requested 2026-12-03');
  });

  it('the page sends in chunks no larger than the server accepts', () => {
    const chunk = Number(/const BULK_CHUNK = (\d+);/.exec(PAGE)?.[1]);
    expect(chunk).toBeGreaterThan(0);
    expect(chunk).toBeLessThanOrEqual(BULK_TASK_MAX);
    expect(PAGE).toContain("api.post<{ changed: number; refused: BulkRefusal[] }>('/tasks/bulk-status', { ids: part, status, reason, completion })");
  });

  it('a row can be ticked only where the server already offers Done or Cancel', () => {
    expect(PAGE).toMatch(/const bulkEligible = \(tk: Task\) => canEditRow\(tk\) && isOpen\(tk\.status\)\s*&& \(nextOf\(tk\)\.includes\('done'\) \|\| nextOf\(tk\)\.includes\('cancelled'\)\);/);
    // and each move is sent only for the ticked rows that move is open for
    expect(PAGE).toContain("const canDoneIds = chosen.filter((tk) => nextOf(tk).includes('done')).map((tk) => tk.id);");
    expect(PAGE).toContain("const canCancelIds = chosen.filter((tk) => nextOf(tk).includes('cancelled')).map((tk) => tk.id);");
  });

  it('Done asks first - for the completion report, since 2026-12-24; Cancel needs a reason; a reload clears the ticks', () => {
    // the report dialog is the asking: one report for every ticked task (task-completion-report-web.spec.ts)
    expect(PAGE).toContain("setCompleteFor({ ids, save: (c) => runBulk('done', ids, undefined, c) });");
    expect(PAGE).toContain('disabled={!bulkReason.trim() || bulkBusy}');
    const load = PAGE.slice(PAGE.indexOf('const load = useCallback('), PAGE.indexOf('const loadFollowups'));
    expect(load).toContain('setSelected(new Set());');
  });
});
