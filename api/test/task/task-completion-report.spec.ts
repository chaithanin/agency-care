import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { TaskService } from '../../src/task/task.service';
import { ManagementService } from '../../src/management/management.service';
import { LinkedTaskService } from '../../src/task-link/linked-task.service';
import { closeTaskData } from '../../src/task-link/task-link.rules';
import { describeTaskEvent } from '../../src/management/task-conversation.rules';
import { BulkTaskStatusDto, UpdateTaskDto } from '../../src/task/dto/task.dto';
import {
  COMPLETION_MAX, COMPLETION_REQUIRED, DECIDES_REQUEST, DECIDE_WITH_REPORT, completionOf, completionProblem, completionRefusal, decidesRequest, hasWorkReport,
  readCompletion, reportText, stampCompletion, withCompletion, COMPLETION_MIN,
} from '../../src/task/task-completion.rules';

/**
 * The completion report (owner, 2026-12-24, verbatim): "When a salesperson completes an activity, they
 * must submit a completion report explaining what happened and the result. Management must be able to
 * see which tasks are completed, which are still pending and which are overdue. Do not automatically
 * mark a task as completed simply because a salesperson opened it or added a comment."
 *
 * The owner then chose "Every manual Done": every screen that marks a task done asks for the report,
 * and the server refuses Done without one; Done done by the system is unchanged.
 *
 * What this proves:
 *  - the rule: both parts required, any text that is not only spaces (owner, 2026-12-27 "Accept any
 *    text"; it was 5 characters), at most 2000; a note in
 *    `reason` is not a report;
 *  - PATCH /tasks/:id refuses Done without it - in plain words, before anything is written or set off -
 *    and keeps it under report.completion with who wrote it and when, every other key of the report
 *    kept;
 *  - the exceptions: a task that already has its report, a Management task whose work report was handed in;
 *  - POST /tasks/bulk-status writes the one report on every task, refuses a bad one once, and without
 *    one lets each task's own rule answer;
 *  - a task opened for a request asks for it too (owner, 2026-12-25), each decision its own, from the
 *    Tasks page and from the task page's Approve; the report stays once the decision went through, also
 *    on a task handed on to the next stage; Management's own Approve, which carries none, is refused;
 *  - the system's own completions are not asked for one, and none goes through the person's path;
 *  - opening a task or commenting on it never changes its status.
 */

type Row = Record<string, any>;

function matches(row: Row, where?: Row): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return (v as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return (v as Row[]).every((w) => matches(row, w));
    if (v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v)) {
      if ('in' in v) return (v.in as unknown[]).includes(row[k]);
      if ('has' in v) return (row[k] ?? []).includes(v.has);
      if ('notIn' in v) return !(v.notIn as unknown[]).includes(row[k]);
      return matches(row, v as Row); // a compound unique key: sourceType_sourceId: { sourceType, sourceId }
    }
    return (row[k] ?? null) === (v ?? null);
  });
}

function table(prefix: string, rows: Row[], defaults: Row = {}) {
  let n = 0;
  return {
    rows,
    findUnique: jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a.where)); return r ? { ...r } : null; }),
    findFirst: jest.fn(async (a: Row) => { const r = rows.find((x) => matches(x, a?.where)); return r ? { ...r } : null; }),
    findMany: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).map((r) => ({ ...r }))),
    count: jest.fn(async (a?: Row) => rows.filter((x) => matches(x, a?.where)).length),
    create: jest.fn(async (a: Row) => { const r = { id: `${prefix}${++n}`, createdAt: new Date(), ...defaults, ...a.data }; rows.push(r); return { ...r }; }),
    update: jest.fn(async (a: Row) => {
      const r = rows.find((x) => matches(x, a.where));
      if (!r) throw new Error('Record to update not found');
      Object.assign(r, a.data);
      return { ...r };
    }),
  };
}

const EMPS: Row[] = [
  { id: 'e-sam', name: 'Sam', userId: 'u-sam', isActive: true, teamId: 'T1' },
  { id: 'e-max', name: 'Max', userId: 'u-max', isActive: true, teamId: null },
];
const who = (id: string, name: string, role: string) => ({ id, name, role, activeRole: role } as never);
const SAM = who('u-sam', 'Sam Seller', 'sales');
const MAX = who('u-max', 'Max Manager', 'manager');

function world(tasks: Row[], linked?: (prisma: Row) => LinkedTaskService) {
  const prisma: Row = {
    user: table('u', [{ id: 'u-max', role: 'manager', isActive: true }]),
    employee: table('e', EMPS.map((e) => ({ ...e }))),
    team: table('team', []),
    agency: table('ag', []),
    taskComment: table('c', []),
    task: table('t', tasks, { status: 'pending', assigneeIds: [], report: null, reason: null, doneAt: null }),
  };
  const notif = { createInApp: jest.fn(async () => null), createInAppFor: jest.fn(async () => null) };
  const messaging = { notifyEmployee: jest.fn(async () => null), notifyEmployeeFor: jest.fn(async () => null) };
  const audit = { log: jest.fn(async () => null) };
  const gate = { isOn: jest.fn(async () => true), channelOn: jest.fn(async () => true) };
  const workflow = { advanceOnTaskDone: jest.fn(async () => null), settleSubtasks: jest.fn(async () => null) };
  const link = linked?.(prisma);
  const svc = new TaskService(prisma as never, { get: () => undefined } as never, workflow as never,
    audit as never, messaging as never, notif as never, gate as never, undefined, link);
  return { prisma, svc, audit, workflow, link, task: (id: string) => prisma.task.rows.find((r: Row) => r.id === id) };
}

const plain = (over: Row = {}): Row => ({
  id: 'T', title: 'Call Elena about the 2-bed unit', status: 'in_progress', type: 'manual', tag: 'call',
  assignedToId: 'e-sam', assigneeIds: ['e-sam'], createdById: 'u-max', dueDate: new Date('2026-12-20'), report: null, ...over,
});
const REPORT = { whatHappened: 'Called Elena, she viewed the plans', result: 'Booked a viewing on Friday' };

// ── the rule ───────────────────────────────────────────────────────────────────────

describe('the rule: what happened and the result, both written', () => {
  it('a report with both parts passes, trimmed', () => {
    expect(completionProblem(REPORT)).toBeNull();
    expect(readCompletion({ whatHappened: '  Called her  ', result: ' Booked ' + 'x' })).toEqual({ whatHappened: 'Called her', result: 'Booked x' });
  });

  it('any text is enough (owner, 2026-12-27 "Accept any text"): the four letters that kept Done closed, one letter, a dot', () => {
    expect(COMPLETION_MIN).toBe(1);
    expect(completionProblem({ whatHappened: 'dddd', result: 'dddd' })).toBeNull();
    expect(completionProblem({ whatHappened: 'x', result: '.' })).toBeNull();
    expect(completionProblem({ whatHappened: ' ok ', result: '   .   ' })).toBeNull();
    expect(readCompletion({ whatHappened: ' dddd ', result: 'ok' })).toEqual({ whatHappened: 'dddd', result: 'ok' });
  });

  const bad: [string, unknown, RegExp][] = [
    ['nothing at all', undefined, /Write the report/],
    ['not an object', 'done', /Write the report/],
    ['an array', [REPORT], /Write the report/],
    ['What happened missing', { result: REPORT.result }, /"What happened"/],
    ['Result missing', { whatHappened: REPORT.whatHappened }, /"Result"/],
    ['What happened empty', { whatHappened: '', result: REPORT.result }, /Write something under "What happened"/],
    ['Result only spaces', { whatHappened: REPORT.whatHappened, result: '   \n\t  ' }, /Write something under "Result"/],
    ['a number instead of text', { whatHappened: 12345, result: REPORT.result }, /"What happened"/],
    ['What happened too long', { whatHappened: 'x'.repeat(COMPLETION_MAX + 1), result: REPORT.result }, /at most 2000/],
    ['Result too long', { whatHappened: REPORT.whatHappened, result: 'y'.repeat(COMPLETION_MAX + 1) }, /"Result" can be at most/],
  ];
  for (const [name, input, why] of bad) {
    it(`NEGATIVE - ${name}`, () => {
      expect(completionProblem(input)).toMatch(why);
      expect(readCompletion(input)).toBeNull();
    });
  }

  it(`CONTROL - exactly ${COMPLETION_MAX} characters is allowed, and the limit is counted after trimming`, () => {
    expect(completionProblem({ whatHappened: 'x'.repeat(COMPLETION_MAX), result: `  ${'y'.repeat(COMPLETION_MAX)}  ` })).toBeNull();
  });

  it('a task needs it unless it already has its report, or the Management work report was handed in', () => {
    expect(completionRefusal({ status: 'pending' }, undefined)).toBe(COMPLETION_REQUIRED);
    expect(completionRefusal({ status: 'pending', report: null }, null)).toBe(COMPLETION_REQUIRED);
    expect(completionRefusal({ status: 'pending' }, REPORT)).toBeNull();
    expect(completionRefusal({ status: 'pending', report: { completion: { ...REPORT, at: 'x', byUserId: 'u' } } }, undefined)).toBeNull();
    expect(completionRefusal({ status: 'in_progress', report: { discussionSummary: 'Talked through prices', visitResult: 'Interested' } }, undefined)).toBeNull();
    // a report sent is judged on its own, even when the task has one
    expect(completionRefusal({ status: 'pending', report: { completion: REPORT } }, { whatHappened: 'x', result: '  ' })).toMatch(/Write something under "Result"/);
  });

  it('NEGATIVE - half a work report, or an empty completion, is not a report', () => {
    expect(hasWorkReport({ discussionSummary: 'Talked', visitResult: '  ' })).toBe(false);
    expect(hasWorkReport({ visitResult: 'Interested' })).toBe(false);
    expect(completionOf({ completion: { whatHappened: '', result: 'x' } })).toBeNull();
    expect(completionOf({ completion: 'yes' })).toBeNull();
    expect(completionOf(null)).toBeNull();
    expect(completionRefusal({ status: 'pending', report: { discussionSummary: 'Talked' } }, undefined)).toBe(COMPLETION_REQUIRED);
  });

  it('the report is put beside every other key of the task\'s report, never over them', () => {
    const before = { discussionSummary: 'a', photos: [{ url: '/p.jpg' }], managerComment: 'well done' };
    const c = { ...REPORT, at: '2026-12-24T03:00:00.000Z', byUserId: 'u-sam', byName: 'Sam' };
    expect(withCompletion(before, c)).toEqual({ ...before, completion: c });
    expect(before).not.toHaveProperty('completion'); // the task's own report object is not changed in place
    expect(withCompletion(null, c)).toEqual({ completion: c });
    expect(withCompletion(['odd'], c)).toEqual({ completion: c });
  });
});

describe('the request shapes at the door', () => {
  const errors = (cls: new () => object, body: unknown) => validateSync(plainToInstance(cls, body) as object).map((e) => e.property);
  it('PATCH /tasks/:id and POST /tasks/bulk-status take `completion: { whatHappened, result }`', () => {
    expect(errors(UpdateTaskDto, { status: 'done', completion: REPORT })).toEqual([]);
    expect(errors(BulkTaskStatusDto, { ids: ['a'], status: 'done', completion: REPORT })).toEqual([]);
    // `reason` is still taken, for older pages
    expect(errors(UpdateTaskDto, { status: 'done', reason: 'note' })).toEqual([]);
  });
  it('NEGATIVE - a completion that is not text, or too long, is refused at the door', () => {
    expect(errors(UpdateTaskDto, { status: 'done', completion: { whatHappened: 5, result: 'Booked it' } })).toContain('completion');
    expect(errors(UpdateTaskDto, { status: 'done', completion: { whatHappened: 'x'.repeat(COMPLETION_MAX + 1), result: 'Booked' } })).toContain('completion');
    expect(errors(UpdateTaskDto, { status: 'done', completion: { text: 5 } })).toContain('completion');
    expect(errors(UpdateTaskDto, { status: 'done', completion: { text: 'x'.repeat(COMPLETION_MAX + 1) } })).toContain('completion');
  });
  it('one report (2026-12-29) passes the door; half of the two parts of before passes it too, and the rule refuses it', () => {
    expect(errors(UpdateTaskDto, { status: 'done', completion: { text: 'Called Elena, booked a viewing' } })).toEqual([]);
    expect(errors(BulkTaskStatusDto, { ids: ['a'], status: 'done', completion: { text: 'Done' } })).toEqual([]);
    expect(errors(BulkTaskStatusDto, { ids: ['a'], status: 'done', completion: { result: 'Booked it' } })).toEqual([]);
    expect(completionProblem({ result: 'Booked it' })).toMatch(/Write something under "What happened"/);
  });
});

// ── one box (owner, 2026-12-29: "combine the 2 boxes together so we can write the report in 1 place") ──

describe('the report is one text; a report of the two parts of before is read as one', () => {
  it('one text passes, trimmed, and is kept as it was written', () => {
    expect(completionProblem({ text: 'Called Elena. She booked a viewing on Friday.' })).toBeNull();
    expect(readCompletion({ text: '  Done  ' })).toEqual({ text: 'Done' });
    expect(stampCompletion({ text: 'Done' }, { id: 'u-sam', name: 'Sam' }, new Date('2026-12-29T16:00:00Z')))
      .toEqual({ text: 'Done', at: '2026-12-29T16:00:00.000Z', byUserId: 'u-sam', byName: 'Sam' });
  });

  const bad: [string, unknown, RegExp][] = [
    ['an empty box', { text: '' }, /Write the report/],
    ['spaces only', { text: '  \n\t ' }, /Write the report/],
    ['not text', { text: 5 }, /Write the report/],
    ['nothing in it', {}, /Write the report/],
    ['too long', { text: 'x'.repeat(COMPLETION_MAX + 1) }, /The report can be at most 2000 characters/],
  ];
  for (const [name, input, why] of bad) {
    it(`NEGATIVE - ${name}`, () => {
      expect(completionProblem(input)).toMatch(why);
      expect(readCompletion(input)).toBeNull();
    });
  }

  it('CONTROL - exactly 2000 characters is a report', () => {
    expect(completionProblem({ text: `  ${'x'.repeat(COMPLETION_MAX)}  ` })).toBeNull();
  });

  it('a report of before is what happened over the result; the same words twice are said once', () => {
    expect(reportText(REPORT)).toBe(`${REPORT.whatHappened}\n${REPORT.result}`);
    expect(reportText({ whatHappened: 'Done', result: 'done ' })).toBe('Done');
    expect(reportText({ text: ' Booked ' })).toBe('Booked');
    expect(reportText(null)).toBe('');
  });

  it('the report a task carries is read as one text, whichever shape it was kept in - and nothing kept is changed', () => {
    const old = { ...REPORT, at: '2026-12-24T03:00:00.000Z', byUserId: 'u-sam', byName: 'Sam' };
    const kept = { report: { completion: old } };
    expect(completionOf(kept.report)).toMatchObject({ text: `${REPORT.whatHappened}\n${REPORT.result}`, byName: 'Sam' });
    expect(kept.report.completion).toEqual(old);
    expect(completionOf({ completion: { text: 'Booked', at: 'x', byUserId: 'u', byName: null } })).toEqual({ text: 'Booked', at: 'x', byUserId: 'u', byName: null });
    expect(completionOf({ completion: { text: '  ' } })).toBeNull();
  });

  it('PATCH /tasks/:id with one text: done, kept as { text, at, byUserId, byName }, and said in the History', async () => {
    const w = world([plain()]);
    await w.svc.update(SAM, 'T', { status: 'done', completion: { text: ' Sent the photos in three sizes ' } } as never);
    await new Promise((r) => setImmediate(r));
    expect(w.task('T').status).toBe('done');
    expect(w.task('T').report.completion).toMatchObject({ text: 'Sent the photos in three sizes', byUserId: 'u-sam' });
    expect(w.task('T').report.completion).not.toHaveProperty('whatHappened');
    const meta = (w.audit.log.mock.calls as unknown[][]).map((c) => c[4] as Row).find((m) => m?.changes?.includes('completion'));
    expect(describeTaskEvent('update', meta)).toContain('Wrote the completion report: Sent the photos in three sizes');
  });

  it('a task closed with a report of before, reopened, closes again without a new one', async () => {
    const w = world([plain({ status: 'pending', report: { completion: { ...REPORT, at: 'x', byUserId: 'u-sam', byName: 'Sam' } } })]);
    await w.svc.update(SAM, 'T', { status: 'done' } as never);
    expect(w.task('T').status).toBe('done');
  });

  it('several at once with one text: the same report on each', async () => {
    const w = world([plain({ id: 'A' }), plain({ id: 'B' })]);
    await w.svc.bulkStatus(MAX, { ids: ['A', 'B'], status: 'done', completion: { text: 'All sent' } });
    for (const id of ['A', 'B']) expect(w.task(id).report.completion).toMatchObject({ text: 'All sent', byUserId: 'u-max' });
  });
});

// ── PATCH /tasks/:id ───────────────────────────────────────────────────────────────

describe('PATCH /tasks/:id - Done by a person', () => {
  it('NEGATIVE - Done without a report is refused in plain words, and nothing is written or set off', async () => {
    const w = world([plain({ workflowInstanceId: 'wf', workflowStep: 1 })]);
    await expect(w.svc.update(SAM, 'T', { status: 'done' } as never)).rejects.toThrow(new BadRequestException(COMPLETION_REQUIRED));
    expect(w.prisma.task.update).not.toHaveBeenCalled();
    expect(w.workflow.advanceOnTaskDone).not.toHaveBeenCalled();
    expect(w.task('T').status).toBe('in_progress');
  });

  it('NEGATIVE - a note in `reason` alone is no longer the report', async () => {
    const w = world([plain()]);
    await expect(w.svc.update(SAM, 'T', { status: 'done', reason: 'Finished the call with the customer' } as never))
      .rejects.toThrow(COMPLETION_REQUIRED);
    expect(w.prisma.task.update).not.toHaveBeenCalled();
  });

  it('NEGATIVE - a report with an empty part is refused with what is missing', async () => {
    const w = world([plain()]);
    await expect(w.svc.update(SAM, 'T', { status: 'done', completion: { whatHappened: 'Called', result: '   ' } } as never))
      .rejects.toThrow('Write something under "Result".');
    expect(w.prisma.task.update).not.toHaveBeenCalled();
  });

  it('with the report: done, and the report is kept under report.completion with who wrote it and when', async () => {
    const w = world([plain({ report: { photos: [{ url: '/a.jpg' }] } })]);
    await w.svc.update(SAM, 'T', { status: 'done', completion: { whatHappened: `  ${REPORT.whatHappened}  `, result: REPORT.result } } as never);
    const t = w.task('T');
    expect(t.status).toBe('done');
    expect(t.doneAt).toBeInstanceOf(Date);
    expect(t.report.photos).toEqual([{ url: '/a.jpg' }]); // the rest of the report is kept
    expect(t.report.completion).toMatchObject({ ...REPORT, byUserId: 'u-sam', byName: 'Sam Seller' });
    expect(new Date(t.report.completion.at).toISOString()).toBe(t.report.completion.at);
  });

  it('a note may still go with it, kept as the task\'s reason as before', async () => {
    const w = world([plain()]);
    await w.svc.update(SAM, 'T', { status: 'done', reason: ' see the photos ', completion: REPORT } as never);
    expect(w.task('T')).toMatchObject({ status: 'done', reason: 'see the photos' });
    expect(w.task('T').report.completion).toMatchObject(REPORT);
  });

  it('the History line says the report was written, with its result', async () => {
    const w = world([plain()]);
    await w.svc.update(SAM, 'T', { status: 'done', completion: REPORT } as never);
    await new Promise((r) => setImmediate(r));
    const meta = (w.audit.log.mock.calls as unknown[][]).map((c) => c[4] as Row).find((m) => m?.changes?.includes('completion'));
    expect(meta).toBeDefined();
    expect(meta!.after).toMatchObject({ status: 'done', completion: `${REPORT.whatHappened}\n${REPORT.result}` });
    expect(describeTaskEvent('update', meta)).toContain(`Wrote the completion report: ${REPORT.whatHappened}`);
  });

  it('a task that already has its report (completed, then reopened) closes again without a new one', async () => {
    const kept = { ...REPORT, at: '2026-12-20T02:00:00.000Z', byUserId: 'u-sam', byName: 'Sam' };
    const w = world([plain({ status: 'pending', report: { completion: kept } })]);
    await w.svc.update(SAM, 'T', { status: 'done' } as never);
    expect(w.task('T').status).toBe('done');
    expect(w.task('T').report.completion).toEqual(kept);
  });

  it('a new report replaces the old one when it is written again', async () => {
    const w = world([plain({ status: 'pending', report: { completion: { ...REPORT, at: 'old', byUserId: 'u-sam', byName: 'Sam' } } })]);
    await w.svc.update(MAX, 'T', { status: 'done', completion: { whatHappened: 'Visited the office again', result: 'Signed the booking' } } as never);
    expect(w.task('T').report.completion).toMatchObject({ result: 'Signed the booking', byUserId: 'u-max' });
  });

  describe('a Management report-flow task', () => {
    const visit = (over: Row = {}) => plain({ id: 'V', tag: 'schedule_visit', type: 'manual', status: 'in_progress', ...over });
    it('closed by a manager after the work report was handed in: no second report is asked', async () => {
      const w = world([visit({ report: { discussionSummary: 'Walked the show unit', visitResult: 'Wants a quote', tags: ['Interested'] } })]);
      await w.svc.update(MAX, 'V', { status: 'done' } as never);
      expect(w.task('V')).toMatchObject({ status: 'done', approvedById: 'u-max' });
      expect(w.task('V').report.discussionSummary).toBe('Walked the show unit');
    });
    it('NEGATIVE - closed by a manager with no report at all: the manager writes one', async () => {
      const w = world([visit()]);
      await expect(w.svc.update(MAX, 'V', { status: 'done', reason: 'Closed by manager' } as never)).rejects.toThrow(COMPLETION_REQUIRED);
      await w.svc.update(MAX, 'V', { status: 'done', completion: { whatHappened: 'Nobody reported, I checked with the customer', result: 'Customer already bought' } } as never);
      expect(w.task('V').status).toBe('done');
    });
  });

  it('CONTROL - every other move needs no report: start, back to pending, cancel with a reason', async () => {
    const w = world([plain({ status: 'pending' })]);
    await w.svc.update(SAM, 'T', { status: 'in_progress' } as never);
    await w.svc.update(SAM, 'T', { status: 'pending' } as never);
    await w.svc.update(SAM, 'T', { status: 'cancelled', reason: 'Customer moved abroad' } as never);
    expect(w.task('T').status).toBe('cancelled');
  });

  it('CONTROL - re-sending Done on a done task is not a change, so nothing is asked', async () => {
    const w = world([plain({ status: 'done' })]);
    await expect(w.svc.update(SAM, 'T', { status: 'done', dueDate: '2026-12-30' } as never)).resolves.toBeDefined();
  });

  it('a report sent with no Done is not written: only a Done keeps one', async () => {
    const w = world([plain()]);
    await w.svc.update(SAM, 'T', { title: 'Call Elena', completion: REPORT } as never);
    expect(w.task('T').report).toBeNull();
    expect(w.task('T').status).toBe('in_progress');
  });
});

// ── POST /tasks/bulk-status ────────────────────────────────────────────────────────

describe('POST /tasks/bulk-status - Done', () => {
  it('the one report is written on every task closed', async () => {
    const w = world([plain({ id: 'A' }), plain({ id: 'B', status: 'pending' })]);
    const r = await w.svc.bulkStatus(MAX, { ids: ['A', 'B'], status: 'done', completion: { whatHappened: ` ${REPORT.whatHappened}`, result: REPORT.result } });
    expect(r).toMatchObject({ changed: 2, refused: [] });
    for (const id of ['A', 'B']) {
      expect(w.task(id).status).toBe('done');
      expect(w.task(id).report.completion).toMatchObject({ ...REPORT, byUserId: 'u-max' });
    }
  });

  it('NEGATIVE - a report that would be refused is refused once, before any task changes', async () => {
    const w = world([plain({ id: 'A' }), plain({ id: 'B' })]);
    await expect(w.svc.bulkStatus(MAX, { ids: ['A', 'B'], status: 'done', completion: { whatHappened: 'hi', result: '   ' } }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(w.prisma.task.update).not.toHaveBeenCalled();
  });

  it('NEGATIVE - no report: each task says what is missing, and one that already has its report still closes', async () => {
    const w = world([
      plain({ id: 'A' }),
      plain({ id: 'B', status: 'pending', report: { completion: { ...REPORT, at: 'x', byUserId: 'u-sam', byName: 'Sam' } } }),
    ]);
    const r = await w.svc.bulkStatus(MAX, { ids: ['A', 'B'], status: 'done' });
    expect(r.changed).toBe(1);
    expect(r.refused).toEqual([{ id: 'A', title: 'Call Elena about the 2-bed unit', reason: COMPLETION_REQUIRED }]);
    expect(w.task('A').status).toBe('in_progress');
    expect(w.task('B').status).toBe('done');
  });

  it('CONTROL - cancelling in bulk asks for its reason only, as before', async () => {
    const w = world([plain({ id: 'A' })]);
    await w.svc.bulkStatus(MAX, { ids: ['A'], status: 'cancelled', reason: 'Old backlog', completion: REPORT });
    expect(w.task('A')).toMatchObject({ status: 'cancelled', reason: 'Old backlog', report: null });
  });
});

// ── a task opened for a request ──────────────────────────────────────────────────

describe('a task opened for a request: Done is the request\'s decision, and it carries its own report (owner, 2026-12-25)', () => {
  const approval = (over: Row = {}) => plain({ id: 'R', tag: 'approval_request', type: 'auto', sourceType: 'approval_request', sourceId: 'ar-1', status: 'pending', ...over });
  /** The request's own service: approving closes the task (closeForRecord), or hands it on, still open. */
  const decided = jest.fn();
  const decider = (how: 'close' | 'hand_on') => (prisma: Row) => {
    const linked = new LinkedTaskService(prisma as never);
    linked.register('approval_request', {
      beforeTaskStatus: async (task, next, actor, opts) => {
        decided(next, opts?.note ?? null);
        if (how === 'close') return linked.closeForRecord('approval_request', task.sourceId!, next as 'done', { actorId: actor.id, note: opts?.note ?? 'Approved' });
        return prisma.task.update({ where: { id: task.id }, data: { assignedToId: 'e-max', assigneeIds: ['e-max'] } });
      },
      describe: async () => null,
      closableBy: async (rows) => new Set(rows.map((r) => r.id)),
    });
    return linked;
  };
  /** The same task from Management's side: the task page's Approve (decideRecord) and Management's own Approve. */
  const mgmtOf = (w: ReturnType<typeof world>) =>
    new ManagementService(w.prisma as never, { createInAppFor: jest.fn(async () => null) } as never, {} as never, undefined, w.link, w.audit as never);
  beforeEach(() => decided.mockClear());

  it('the kinds are the ones Management\'s quick Done leaves to the request, and all of them are managed elsewhere', () => {
    expect([...DECIDES_REQUEST].sort()).toEqual(['agency_request', 'approval_request', 'expense_claim', 'leave_request', 'purchase_request']);
    const quick = fs.readFileSync(path.join(__dirname, '../../src/management/task-quick.rules.ts'), 'utf8');
    const listed = /const DECIDED_ON_THE_RECORD = \[([^\]]+)\]/.exec(quick)?.[1].match(/'[a-z_]+'/g)?.map((x) => x.slice(1, -1)).sort();
    expect(listed).toEqual([...DECIDES_REQUEST].sort());
    expect(decidesRequest(approval() as never)).toBe(true);
    // a help request is work done, not a decision: its Done asks for the report as any task's does
    expect(decidesRequest(plain({ tag: 'help_request', helpRequestId: 'h1' }) as never)).toBe(false);
    expect(completionRefusal(plain({ tag: 'help_request', helpRequestId: 'h1' }) as never, undefined)).toBe(COMPLETION_REQUIRED);
  });

  it('NEGATIVE - Done with no report is refused, in plain words, before anything is decided', async () => {
    const w = world([approval()], decider('close'));
    await expect(w.svc.update(SAM, 'R', { status: 'done' } as never)).rejects.toThrow(new BadRequestException(COMPLETION_REQUIRED));
    expect(decided).not.toHaveBeenCalled();
    expect(w.task('R')).toMatchObject({ status: 'pending', report: null });
    expect(w.prisma.task.update).not.toHaveBeenCalled();
  });

  it('NEGATIVE - a report with an empty part is refused the same way, before anything is decided', async () => {
    const w = world([approval()], decider('close'));
    await expect(w.svc.update(SAM, 'R', { status: 'done', completion: { whatHappened: ' ', result: 'Approved the request' } } as never))
      .rejects.toThrow('Write something under "What happened".');
    expect(decided).not.toHaveBeenCalled();
    expect(w.task('R').status).toBe('pending');
    expect(w.prisma.taskComment.create).not.toHaveBeenCalled();
  });

  it('NEGATIVE - a report an earlier decision left does not count: every decision writes its own', async () => {
    const earlier = { completion: { ...REPORT, at: '2026-12-24T03:00:00.000Z', byUserId: 'u-max', byName: 'Max' } };
    expect(completionRefusal(approval({ report: earlier }) as never, undefined)).toBe(COMPLETION_REQUIRED);
    const w = world([approval({ report: earlier })], decider('close'));
    await expect(w.svc.update(SAM, 'R', { status: 'done' } as never)).rejects.toThrow(COMPLETION_REQUIRED);
    expect(decided).not.toHaveBeenCalled();
    // CONTROL - a task that is not a request's keeps the old rule: its report from before still counts
    expect(completionRefusal(plain({ status: 'pending', report: earlier }) as never, undefined)).toBeNull();
  });

  it('decided and closed: the task keeps the report, with who wrote it', async () => {
    const w = world([approval()], decider('close'));
    await w.svc.update(SAM, 'R', { status: 'done', completion: REPORT } as never);
    expect(decided).toHaveBeenCalledWith('done', null);
    expect(w.task('R').status).toBe('done');
    expect(w.task('R').report.completion).toMatchObject({ ...REPORT, byUserId: 'u-sam' });
  });

  it('one stage approved and the task handed on, still open: that stage\'s report stays on it', async () => {
    const w = world([approval()], decider('hand_on'));
    await w.svc.update(SAM, 'R', { status: 'done', completion: REPORT } as never);
    expect(w.task('R')).toMatchObject({ status: 'pending', assignedToId: 'e-max' });
    expect(w.task('R').report.completion).toMatchObject({ ...REPORT, byUserId: 'u-sam' });
  });

  it('the task page\'s "Approve the request" asks for it too: refused with none or an empty part, nothing decided', async () => {
    const w = world([approval()], decider('close'));
    const mgmt = mgmtOf(w);
    await expect(mgmt.decideRecord(MAX, 'R', 'approve')).rejects.toThrow(new BadRequestException(COMPLETION_REQUIRED));
    await expect(mgmt.decideRecord(MAX, 'R', 'approve', 'Fine by me', { whatHappened: 'Read it', result: '' }))
      .rejects.toThrow('Write something under "Result".');
    expect(decided).not.toHaveBeenCalled();
    expect(w.task('R')).toMatchObject({ status: 'pending', report: null });
    expect(w.prisma.task.update).not.toHaveBeenCalled();
  });

  it('approved from the task page with the report: decided, closed, the report kept and in the History', async () => {
    const w = world([approval({ report: { photos: [{ url: '/a.jpg' }] } })], decider('close'));
    const out = await mgmtOf(w).decideRecord(MAX, 'R', 'approve', 'Fine by me', REPORT) as Row;
    expect(decided).toHaveBeenCalledWith('done', 'Fine by me');
    expect(w.task('R').status).toBe('done');
    expect(w.task('R').report).toEqual({ photos: [{ url: '/a.jpg' }], completion: expect.objectContaining({ ...REPORT, byUserId: 'u-max', byName: 'Max Manager' }) });
    expect(out.report.completion).toMatchObject(REPORT);
    expect(w.audit.log).toHaveBeenCalledWith('u-max', 'update', 'task', 'R', expect.objectContaining({
      changes: ['completion'], before: { completion: null }, after: expect.objectContaining({ completion: `${REPORT.whatHappened}\n${REPORT.result}` }),
    }));
  });

  it('approved from the task page on a stage that hands the task on: the stage\'s report stays on the open task', async () => {
    const w = world([approval()], decider('hand_on'));
    await mgmtOf(w).decideRecord(MAX, 'R', 'approve', undefined, REPORT);
    expect(w.task('R').status).toBe('pending');
    expect(w.task('R').report.completion).toMatchObject({ ...REPORT, byUserId: 'u-max' });
  });

  it('CONTROL - rejecting from the task page carries its reason, not a report', async () => {
    const w = world([approval()], decider('close'));
    await mgmtOf(w).decideRecord(MAX, 'R', 'reject', 'Over budget');
    expect(decided).toHaveBeenCalledWith('cancelled', 'Over budget');
    expect(w.task('R')).toMatchObject({ status: 'cancelled', report: null });
  });

  it('NEGATIVE - Management\'s own Approve carries no report, so it is refused on a request\'s task, nothing decided', async () => {
    const w = world([approval()], decider('close'));
    await expect(mgmtOf(w).approve(MAX, 'R')).rejects.toThrow(new BadRequestException(DECIDE_WITH_REPORT));
    expect(decided).not.toHaveBeenCalled();
    expect(w.task('R').status).toBe('pending');
  });
});

// ── the system's completions ───────────────────────────────────────────────────────

describe('Done by the system is unchanged', () => {
  it('a record closing its task (closeTaskData / closeForRecord) needs no report', async () => {
    expect(closeTaskData('done', { status: 'pending' })).toMatchObject({ status: 'done' });
    const w = world([plain({ id: 'R', sourceType: 'approval_request', sourceId: 'ar-9', status: 'pending' })]);
    const linked = new LinkedTaskService(w.prisma as never);
    await linked.closeForRecord('approval_request', 'ar-9', 'done', { actorId: 'u-max', note: 'Approved on the Approvals page' });
    expect(w.task('R').status).toBe('done');
    expect(w.task('R').report).toBeNull();
  });

  it('a manager approving a submitted work report closes it as before', async () => {
    const w = world([plain({ id: 'V', tag: 'schedule_visit', status: 'submitted', report: { discussionSummary: 'Showed the unit', visitResult: 'Will book' } })]);
    const mgmt = new ManagementService(w.prisma as never, { createInAppFor: jest.fn(async () => null) } as never, {} as never);
    await mgmt.approve(MAX, 'V');
    expect(w.task('V')).toMatchObject({ status: 'done', approvedById: 'u-max' });
  });

  it('no service outside the Tasks module calls the person\'s path (TaskService.update / bulkStatus)', () => {
    // A system completion routed through TaskService.update would be refused for want of a report. If
    // one ever has to, it needs an explicit system option there - not a weaker rule.
    const root = path.join(__dirname, '../../src');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, f.name);
        if (f.isDirectory()) { if (f.name !== 'task') walk(p); continue; }
        if (!f.name.endsWith('.ts') || f.name.endsWith('.spec.ts')) continue;
        const src = fs.readFileSync(p, 'utf8');
        if (!/from '\.\.\/(\.\.\/)?task\/task\.service'/.test(src)) continue;
        // the constructor parameter typed TaskService, by whatever name
        for (const m of src.matchAll(/(\w+)\??\s*:\s*TaskService\b/g)) {
          if (new RegExp(`this\\.${m[1]}\\??\\.(update|bulkStatus)\\(`).test(src)) offenders.push(path.relative(root, p));
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});

// ── opening and commenting ─────────────────────────────────────────────────────────

/** A database that answers every read with nothing and records every write. */
function recordingPrisma(task: Row) {
  const writes: string[] = [];
  const model = (name: string) => new Proxy({}, {
    get: (_t, op: string) => jest.fn(async (a?: Row) => {
      if (['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany'].includes(op)) {
        writes.push(`${name}.${op}`);
        return op === 'create' ? { id: 'new', createdAt: new Date(), ...(a?.data ?? {}) } : { count: 0 };
      }
      if (name === 'task' && (op === 'findUnique' || op === 'findFirst')) return { ...task, assignedTo: { id: 'e-sam', name: 'Sam', userId: 'u-sam', teamId: 'T1', position: 'sales' }, agency: null, visitPlan: null };
      if (op === 'findMany' || op === 'groupBy') return [];
      if (op === 'count') return 0;
      return null;
    }),
  });
  const prisma = new Proxy({}, { get: (_t, name: string) => (name === '$transaction' ? async (x: unknown) => x : model(name)) });
  return { prisma, writes };
}

describe('opening a task or commenting on it never changes its status', () => {
  const open = plain({ status: 'pending' });

  it('GET /tasks/:id reads, and writes nothing', async () => {
    const { prisma, writes } = recordingPrisma(open);
    const svc = new TaskService(prisma as never, { get: () => undefined } as never, {} as never, { log: jest.fn() } as never, {} as never, {} as never, {} as never);
    const t = await svc.get(MAX, 'T');
    expect(t.status).toBe('pending');
    expect(writes).toEqual([]);
  });

  it('GET /management/tasks/:id (the task page) writes no task', async () => {
    const { prisma, writes } = recordingPrisma(open);
    const mgmt = new ManagementService(prisma as never, {} as never, {} as never);
    const t = await mgmt.get(MAX, 'T');
    expect(t.status).toBe('pending');
    expect(writes.filter((w) => w.startsWith('task.'))).toEqual([]);
  });

  it('a comment on the task is written as a comment, and the task is not touched', async () => {
    const { prisma, writes } = recordingPrisma(open);
    const mgmt = new ManagementService(prisma as never, { createInAppFor: jest.fn(async () => null) } as never, {} as never);
    await mgmt.addComment(MAX, 'T', 'Called her, she will think about it');
    expect(writes).toContain('taskComment.create');
    expect(writes.filter((w) => w.startsWith('task.'))).toEqual([]);
  });

  it('in the source: the read and comment paths hold no task status write', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../src/management/management.service.ts'), 'utf8');
    const body = (name: string) => {
      const at = src.indexOf(`  async ${name}(`);
      expect(at).toBeGreaterThan(-1);
      const next = src.indexOf('\n  async ', at + 10);
      return src.slice(at, next === -1 ? undefined : next);
    };
    for (const name of ['get', 'comments', 'addComment', 'history', 'remind']) {
      expect(body(name)).not.toMatch(/task\.(update|updateMany|upsert)\(/);
    }
    const tasks = fs.readFileSync(path.join(__dirname, '../../src/task/task.service.ts'), 'utf8');
    const get = tasks.slice(tasks.indexOf('  async get(user: RequestUser, id: string)'), tasks.indexOf('  private async actor('));
    expect(get).not.toMatch(/task\.(update|updateMany|upsert)\(/);
  });
});
