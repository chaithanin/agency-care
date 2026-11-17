import { readFileSync } from 'fs';
import { join } from 'path';
import { tasksForSellers } from '../../../web/src/api/planTasks';

/**
 * Tasks on the Activity Plan (owner, 2026-11-17: "task can go to pipeline and also to staff
 * calendar and plan").
 *
 * Two of those three already worked. `/appointments/calendar` merges tasks by `dueDate` and My Day
 * lists them; the Activity Plan read `/visits/plans` and nothing else, so a follow-up raised from a
 * deal was absent from the page a salesperson actually plans their week on — the acceptance written
 * into task-origin.rules.ts ("the assignee's schedule, activity plan and calendar") was two thirds
 * met and nobody had noticed the third.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const PAGE = WEB('pages', 'PlansPage.tsx');

const task = (over: Record<string, unknown> = {}) => ({
  id: 't', assignedTo: { id: 'emp-anna' }, assigneeIds: ['emp-anna'], ...over,
} as never);

describe('which tasks the seller filter leaves', () => {
  const anna = task({ id: 'a' });
  const ben = task({ id: 'b', assignedTo: { id: 'emp-ben' }, assigneeIds: ['emp-ben'] });
  const shared = task({ id: 's', assignedTo: { id: 'emp-ben' }, assigneeIds: ['emp-ben', 'emp-anna'] });
  const all = [anna, ben, shared];

  it('no sellers selected means every task, not none', () => {
    // The failure that would be invisible: an empty filter treated as "match nothing" empties the
    // list on first load, and an empty list reads as "no work this week".
    expect(tasksForSellers(all, [])).toHaveLength(3);
  });

  it('a selected seller gets their own', () => {
    expect(tasksForSellers(all, ['emp-ben']).map((t) => (t as { id: string }).id)).toEqual(['b', 's']);
  });

  it('a task somebody merely SHARES is still on their week', () => {
    // My Day uses the same "owner OR assignee" rule. If this list used owner only, the two pages
    // would disagree about the same person's day and neither would look wrong on its own.
    expect(tasksForSellers(all, ['emp-anna']).map((t) => (t as { id: string }).id)).toEqual(['a', 's']);
  });

  it('several sellers are a union, not an intersection', () => {
    expect(tasksForSellers(all, ['emp-anna', 'emp-ben'])).toHaveLength(3);
  });

  it('a seller with nothing gets an empty list rather than everything', () => {
    expect(tasksForSellers(all, ['emp-nobody'])).toEqual([]);
  });

  it('a task with no owner at all is not matched by a blank id', () => {
    // Found by this test, and the rule was changed rather than the expectation: `assignedTo?.id
    // ?? ''` matched every unassigned task as soon as a blank got into the selection, which a
    // multi-select can produce. A filter of nothing but blanks means "no filter", not "orphans".
    const orphan = task({ id: 'o', assignedTo: null, assigneeIds: [] });
    expect(tasksForSellers([orphan], ['emp-anna'])).toEqual([]);
    expect(tasksForSellers([orphan], ['', 'emp-anna'])).toEqual([]);
    expect(tasksForSellers([orphan], [''])).toHaveLength(1); // blanks only = unfiltered
  });

  it('a task with no assigneeIds field at all does not throw', () => {
    const thin = task({ id: 'n', assignedTo: { id: 'emp-anna' }, assigneeIds: undefined });
    expect(tasksForSellers([thin], ['emp-anna'])).toHaveLength(1);
  });
});

describe('the page asks for the right thing', () => {
  it('fetches tasks over the SAME dates as the plans, so the two halves describe one week', () => {
    expect(PAGE).toContain("api.get<PlanTask[]>('/tasks', { params: { from: dateFrom, to: dateTo } })");
    expect(PAGE).toContain('useEffect(() => { loadTasks(); }, [dateFrom, dateTo]);');
  });

  it('keeps tasks OUT of the visit-plan table', () => {
    // A task is not a plan. Mixing them would make "how many plans this week" — a count this page
    // already prints — mean something new without saying so.
    const count = PAGE.indexOf("{t('pl.planCount')}");
    expect(count).toBeGreaterThan(-1);
    expect(PAGE.slice(count - 400, count)).toContain('filteredPlans.length');
    expect(PAGE.slice(count - 400, count)).not.toContain('visibleTasks');
  });

  it('says how many it is hiding when the seller filter is narrowing the list', () => {
    // Otherwise a filtered list and a short week look identical.
    expect(PAGE).toContain('visibleTasks.length !== tasks.length');
    expect(PAGE).toContain('of {tasks.length}');
  });

  it('an empty list says why it is empty, with the dates it looked at', () => {
    expect(PAGE).toContain('No tasks are due between {dateFrom} and {dateTo}');
  });

  it('a failed fetch is reported rather than shown as no tasks', () => {
    // The trap this page has hit before: an error swallowed into an empty array is indistinguishable
    // from a quiet week.
    expect(PAGE).toContain('<LoadError what="tasks"');
    expect(PAGE).toContain('setTasksError(errMsg(e))');
    // Control: the success path really does set rows, so the error path is not the only one wired.
    expect(PAGE).toContain('setTasks(Array.isArray(r.data) ? r.data : [])');
  });

  it('links a task back to the deal it was raised from', () => {
    // Matches PATH.deal in api/src/task/task-origin.rules.ts, which is where "where does a task
    // open" is decided.
    expect(PAGE).toContain('to={`/deals?open=${tk.dealId}`}');
  });

  it('the filter rule is imported, not written out again in the page', () => {
    expect(PAGE).toContain("import { tasksForSellers } from '../api/planTasks';");
    expect(PAGE).toContain('tasksForSellers(tasks, filterEmployees)');
    // Paired negative: a second copy of the rule in the page would drift from the tested one.
    expect(PAGE).not.toContain('const wanted = new Set(filterEmployees)');
  });
});
