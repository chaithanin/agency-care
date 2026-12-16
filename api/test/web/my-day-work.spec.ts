import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { TaskService } from '../../src/task/task.service';
import { TASK_KINDS } from '../../src/management/task-category.rules';
import { WORK_KINDS } from '../../src/work-ledger/work-ledger.rules';
import { ACTIVITY_CATEGORIES as SERVER_CATEGORIES } from '../../src/appointment/activity-category';
import {
  ALL_SELLERS, CALL_OR_TEXT_FIGURE, DAY_WORK_FIGURES, TASK_CATEGORIES, categoryCounts, dayWorkFigures, isAllSellers, matchesAll, searchWordsOf, workCount,
} from '../../../web/src/utils/myDayWork';

/**
 * My Day & Tasks (owner, 2026-12-15): more figures (sold, holding, visit agency, visit us, call, text),
 * all sellers, a category filter, a keyword search, and every figure clickable. The person picker
 * offers some roles their own team only, and "All sellers" is never more than that.
 *
 * What these tests hold:
 *  - the new figures are the work ledger's kinds, so My Day counts what Seller Report Performance
 *    counts, and a figure opens the records it counted;
 *  - "All sellers" asks the ledger with no person, and the ledger answers for the people this reader
 *    may see (WorkLedgerService.scopeOf), never more;
 *  - the Tasks tab's categories are the server's, stamped on each row of GET /tasks;
 *  - the visits list and the Tasks tab filter by category and by words.
 */

const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const MYDAY = web('pages', 'MyDayPage.tsx');
const TASKS = web('pages', 'TasksPage.tsx');

describe('the figures', () => {
  it('sold, holding, visit agency, visit us, call and text, in that order', () => {
    expect(DAY_WORK_FIGURES.map((f) => f.label)).toEqual(['Sold', 'Holding', 'Visit agency', 'Visit us', 'Call', 'Text']);
  });

  it('every one counts kinds of the work ledger, so it agrees with Seller Report Performance', () => {
    for (const f of [...DAY_WORK_FIGURES, CALL_OR_TEXT_FIGURE]) for (const k of f.kinds) expect(WORK_KINDS).toContain(k);
  });

  it('Call / Text work nobody said was a call or a text gets its own figure, only when there is some', () => {
    expect(dayWorkFigures({ call_or_text: 0 })).toHaveLength(6);
    expect(dayWorkFigures({ call_or_text: 2 }).map((f) => f.label)).toContain('Call or text');
    expect(dayWorkFigures(null)).toHaveLength(6);
  });

  it('a figure is the sum of its kinds; nothing recorded is 0', () => {
    expect(workCount({ sold: 3, holding: 1 }, ['sold'])).toBe(3);
    expect(workCount({}, ['visit_agency'])).toBe(0);
    expect(workCount(undefined, ['sold'])).toBe(0);
  });

  it('My Day reads them from the ledger, for the person on screen or for everyone this reader may see', () => {
    expect(MYDAY).toContain("api.get<WorkSellers>('/work-ledger/sellers', { params })");
    expect(MYDAY).toContain("const params = { from, to, ...(workFor !== ALL_SELLERS.id ? { employeeId: workFor } : {}) };");
    expect(MYDAY).toContain("const workFor = allView ? ALL_SELLERS.id : data?.employee?.id ?? null;");
  });

  it('every new figure opens the records it counted, for the same people and days', () => {
    expect(MYDAY).toContain('{workStats.map((s) => <Stat key={s.label} {...s} />)}');
    expect(MYDAY).toContain("filter: { from, to, kind: f.kinds.join(','), ...(employeeId ? { employeeId } : {}) },");
    expect(MYDAY).toContain('<WorkListDialog open={workOpen} onClose={() => setWorkOpen(null)} />');
    // the old figures are unchanged, and a figure still cannot be drawn without a click
    expect(MYDAY).toContain('{stats.map((s) => <Stat key={s.label} {...s} />)}');
    expect(MYDAY).toMatch(/function Stat\([^)]*onClick: \(\) => void \}\)/);
  });
});

describe('All sellers', () => {
  it('is the first choice of the picker the page already had, which offers only the people this account may open', () => {
    expect(isAllSellers(ALL_SELLERS)).toBe(true);
    expect(isAllSellers({ id: 'u1' })).toBe(false);
    expect(isAllSellers(null)).toBe(false);
    expect(MYDAY).toContain('options={[ALL_SELLERS, ...userOpts]}');
    expect(MYDAY).toMatch(/api\.get<UserOpt\[\]>\('\/users\/options', \{ params: \{ viewable: true \} \}\)/);
    // drawn only for those who may look at others
    expect(MYDAY).toMatch(/\{canViewOthers && \(\s*<Autocomplete\s*options=\{\[ALL_SELLERS/);
  });

  it('asks the ledger with no person, so the ledger\'s own rule decides whose work: a team leader gets their team', () => {
    const svc = readFileSync(join(__dirname, '..', '..', 'src', 'work-ledger', 'work-ledger.service.ts'), 'utf8');
    const sellers = svc.slice(svc.indexOf('async sellers('), svc.indexOf('async agencies('));
    expect(sellers).toContain('const scope = await this.scopeOf(user);');
    expect(svc).toMatch(/if \(level === 'team'\) \{\s*const ids = await this\.visibility\.teamEmployeeIds\(user\);/);
  });

  it('does not ask for a day\'s plans: those are one person\'s', () => {
    expect(MYDAY).toContain('if (allView) return Promise.resolve();');
    expect(MYDAY).toContain('Choose one person to see their plans, appointments and office visit reports.');
  });

  it('a row for each seller, each number opening that seller\'s records; a search over the sellers', () => {
    expect(MYDAY).toContain('onClick={() => openWork(f, r.employeeId, r.name)}');
    expect(MYDAY).toContain('matchesAll(sellerWords, [r.name, r.team])');
  });
});

describe('category and words', () => {
  it('every word must be somewhere on the row', () => {
    const w = searchWordsOf('  Siam  CALL ');
    expect(w).toEqual(['siam', 'call']);
    expect(matchesAll(w, ['Siam Homes', 'Call / Text'])).toBe(true);
    expect(matchesAll(w, ['Siam Homes', null])).toBe(false);
    expect(matchesAll([], [])).toBe(true);
  });

  it('the categories the rows have, with their counts, in the list\'s order; an unknown one last', () => {
    const rows = [{ c: 'call' }, { c: 'visit' }, { c: 'call' }, { c: null }, { c: 'mystery' }];
    expect(categoryCounts(rows, (r) => r.c, TASK_CATEGORIES)).toEqual([
      { key: 'call', label: 'Call', count: 2 },
      { key: 'visit', label: 'Visit', count: 1 },
      { key: 'other', label: 'Other', count: 1 },
      { key: 'mystery', label: 'mystery', count: 1 },
    ]);
  });

  it('the Tasks tab offers the server\'s task categories, word for word', () => {
    expect(Object.fromEntries(TASK_CATEGORIES.map((c) => [c.key, c.label]))).toEqual(TASK_KINDS);
  });

  it('the visits list offers the Activity Calendar\'s categories, which My Day now sends on each visit', () => {
    const sched = readFileSync(join(__dirname, '..', '..', 'src', 'scheduling', 'scheduling.service.ts'), 'utf8');
    expect(sched).toContain('category: planCategory(p),');
    expect(SERVER_CATEGORIES.length).toBeGreaterThan(0);
    expect(MYDAY).toContain('categoryCounts(data.visits, (v) => v.category, ACTIVITY_CATEGORIES)');
    expect(MYDAY).toContain('{shownVisits.map((v) => {');
  });

  it('the Tasks tab filters by category and by words, beside its other filters', () => {
    expect(TASKS).toContain("categoryCounts(beforeCategory, (tk) => tk.category?.key, TASK_CATEGORIES)");
    expect(TASKS).toMatch(/label="Category" value=\{filterCategory\}/);
    expect(TASKS).toMatch(/label="Search" placeholder="Title, details, agency, customer, person" value=\{filterWords\}/);
    expect(TASKS).toContain("setFilterCategory(''); setFilterWords('');");
  });
});

type Row = Record<string, any>;
function taskService(rows: Row[], deals: Row[] = [], won: string[] = ['sold']) {
  const asked: string[] = [];
  const prisma: Row = new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, op: string) => async (args: Row) => {
        asked.push(`${model}.${op}`);
        if (model === 'task' && op === 'findMany') return rows;
        if (model === 'booking' && op === 'findMany') return deals.filter((d) => args.where.id.in.includes(d.id));
        if (model === 'dealStage' && op === 'findMany') return won.map((key) => ({ key }));
        return op === 'count' ? 0 : op.endsWith('Many') ? [] : null;
      },
    }),
  });
  return { svc: new TaskService(prisma as never, { get: () => undefined } as never, {} as never, {} as never, {} as never, {} as never, {} as never), asked };
}

describe('GET /tasks rows carry their category', () => {
  const MANAGER = { id: 'u-m', role: 'manager' } as never;
  const task = (over: Row): Row => ({
    id: 't', title: 'T', status: 'pending', type: 'manual', tag: null, dealId: null, customerLeadId: null, visitPlan: null,
    assignedToId: 'e1', assigneeIds: [], createdById: 'u-m', privateOwnerId: null, sourceType: null, sourceId: null, ...over,
  });

  it('read from what the task records: its tag, its activity, its deal', async () => {
    const { svc } = taskService([
      task({ id: 'a', tag: 'call' }),
      task({ id: 'b', visitPlan: { id: 'p', planDate: null, workflowTemplate: 'routine_visit', actionType: 'visit', customerType: null } }),
      task({ id: 'c', dealId: 'd-won' }),
      task({ id: 'd', dealId: 'd-open' }),
      task({ id: 'e', tag: 'general' }),
    ], [{ id: 'd-won', status: 'sold' }, { id: 'd-open', status: 'holding_reservation' }]);
    const rows = (await svc.list(MANAGER, {})) as Row[];
    expect(Object.fromEntries(rows.map((r) => [r.id, r.category]))).toEqual({
      a: { key: 'call', label: 'Call' },
      b: { key: 'visit', label: 'Visit' },
      c: { key: 'sold', label: 'Sold' },
      d: { key: 'customer', label: 'Customer' },
      e: { key: 'task', label: 'Task' },
    });
  });

  it('the deals are read once for the whole list, and not at all when no task has one', async () => {
    const withDeals = taskService([task({ id: 'c', dealId: 'd1' }), task({ id: 'd', dealId: 'd2' })], [{ id: 'd1', status: 'x' }]);
    await withDeals.svc.list(MANAGER, {});
    expect(withDeals.asked.filter((a) => a === 'booking.findMany')).toHaveLength(1);
    const none = taskService([task({ id: 'a', tag: 'call' })]);
    await none.svc.list(MANAGER, {});
    expect(none.asked).not.toContain('booking.findMany');
  });
});
