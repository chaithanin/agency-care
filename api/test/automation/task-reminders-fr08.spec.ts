import { readFileSync } from 'fs';
import { join } from 'path';
import { assigneesOf, tallyByAssignee } from '../../src/automation/task-reminders.rules';

/**
 * FR08 - a co-assignee saw the task but was never reminded about it (2026-10-12).
 *
 * Both task reminder crons grouped by `assignedToId` alone:
 *
 *     prisma.task.groupBy({ by: ['assignedToId'], ... })   // 13:00 and 18:00
 *
 * while the task LIST has respected co-assignees all along:
 *
 *     OR: [{ assignedToId: empId }, { assigneeIds: { has: empId } }]
 *
 * So somebody added to a task could open their own page, see it waiting, and never receive a
 * single reminder about it. The requirement words this as "apply these rules to assigned users,
 * not only sellers".
 *
 * ── The trap in the obvious fix ───────────────────────────────────────────────
 *
 * Counting from `assigneeIds` alone looks equivalent and is not. That column defaults to `[]` and
 * is written only by `TaskService.create`, so every task created before the field existed has an
 * empty array and a perfectly good `assignedToId`. Switching to `assigneeIds` would have stopped
 * reminding the owners of all those older tasks - and it would have looked like "reminders just
 * stopped for some people", which is close to untraceable.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

describe('assigneesOf', () => {
  it('the primary alone, when there are no co-assignees', () => {
    expect(assigneesOf({ assignedToId: 'e1', assigneeIds: [] })).toEqual(['e1']);
  });

  it('a LEGACY task - empty assigneeIds - still has its owner reminded', () => {
    // The whole reason this is a union. Tasks predating the column look exactly like this.
    expect(assigneesOf({ assignedToId: 'e1' })).toEqual(['e1']);
    expect(assigneesOf({ assignedToId: 'e1', assigneeIds: null })).toEqual(['e1']);
  });

  it('everyone on a shared task, primary first', () => {
    expect(assigneesOf({ assignedToId: 'e1', assigneeIds: ['e1', 'e2', 'e3'] })).toEqual(['e1', 'e2', 'e3']);
  });

  it('a co-assignee who is NOT in assigneeIds is still included', () => {
    // Belt and braces: the two fields are unioned, never trusted to agree.
    expect(assigneesOf({ assignedToId: 'e1', assigneeIds: ['e2'] })).toEqual(['e1', 'e2']);
  });

  it('nobody is counted twice', () => {
    expect(assigneesOf({ assignedToId: 'e1', assigneeIds: ['e1', 'e1'] })).toEqual(['e1']);
  });

  it('blanks and whitespace are not people', () => {
    expect(assigneesOf({ assignedToId: '  ', assigneeIds: ['', '  ', 'e2'] })).toEqual(['e2']);
  });

  it('a task with no assignee contributes nobody, not an empty key', () => {
    expect(assigneesOf({ assignedToId: null, assigneeIds: [] })).toEqual([]);
    expect(assigneesOf({})).toEqual([]);
  });
});

describe('tallyByAssignee', () => {
  const sort = (rows: { empId: string; n: number }[]) => [...rows].sort((a, b) => a.empId.localeCompare(b.empId));

  it('one task, three people: each of them has one task', () => {
    // Deliberately NOT the visit rule. A shared visit is one visit for the company; a shared task
    // is a real task for each person, because the message is "you have N tasks" and all three do.
    expect(sort(tallyByAssignee([{ assignedToId: 'e1', assigneeIds: ['e1', 'e2', 'e3'] }])))
      .toEqual([{ empId: 'e1', n: 1 }, { empId: 'e2', n: 1 }, { empId: 'e3', n: 1 }]);
  });

  it('counts across several tasks', () => {
    const rows = [
      { assignedToId: 'e1', assigneeIds: ['e1', 'e2'] },
      { assignedToId: 'e1', assigneeIds: ['e1'] },
      { assignedToId: 'e2', assigneeIds: [] },
    ];
    expect(sort(tallyByAssignee(rows))).toEqual([{ empId: 'e1', n: 2 }, { empId: 'e2', n: 2 }]);
  });

  it('a legacy task and a modern one tally together', () => {
    const rows = [{ assignedToId: 'e1' }, { assignedToId: 'e1', assigneeIds: ['e1', 'e2'] }];
    expect(sort(tallyByAssignee(rows))).toEqual([{ empId: 'e1', n: 2 }, { empId: 'e2', n: 1 }]);
  });

  it('no tasks means nobody is messaged', () => {
    expect(tallyByAssignee([])).toEqual([]);
    expect(tallyByAssignee(undefined as never)).toEqual([]);
  });

  it('tasks with no assignee are skipped rather than producing a blank recipient', () => {
    expect(tallyByAssignee([{ assignedToId: null, assigneeIds: [] }])).toEqual([]);
  });
});

describe('both crons use it', () => {
  const src = SRC('automation', 'automation.scheduler.ts');

  it('neither reminder groups by assignedToId any more', () => {
    expect(src).not.toContain("groupBy({ by: ['assignedToId']");
  });

  it('both read the fields the tally needs', () => {
    const hits = src.split('select: { assignedToId: true, assigneeIds: true }').length - 1;
    expect(hits).toBe(2); // 13:00 pending, 18:00 still-open-today
  });

  it('both hand their rows to the tally', () => {
    expect(src.split('tallyByAssignee(rows)').length - 1).toBe(2);
  });

  it('the reads are capped, so one bad day cannot load the whole table', () => {
    expect(src.split('take: 5000').length - 1).toBe(2);
  });
});

describe('a migration should be visible in the boot log', () => {
  // The onboarding participants table was proved by probing an endpoint, because its migration
  // printed nothing and the standard boot-steps check could not see it. One line fixes that for
  // this migration and sets the expectation for the next one.
  it('the participants migration announces itself', () => {
    expect(SRC('prisma', 'prisma.service.ts')).toContain("this.logger.log('Onboarding participants table ready')");
  });
});
