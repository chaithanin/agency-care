import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { bangkokToday, dayRangeFilter } from '../common/day-range';
import { SELLING_POSITIONS } from '../common/positions';
import { StaffEntry, staffDirectory, staffMatching } from '../common/staff-search';
import { WorkVisibility, WorkVisibilityService } from '../common/work-visibility';
import { searchWords } from '../common/written-report';
import { taskDaysOverdue } from '../task/task-overdue.rules';
import { onAnyTaskWhere, onTaskWhere, peopleOnTask } from '../task/task-people.rules';
import { seenBy } from '../task/task-private.rules';
import { departmentWhere } from '../task/task-department.rules';
import { MGMT_TASKS, ManagementService } from './management.service';
import { SORT_COLUMNS, TaskExtrasService, taskSorts } from './task-extras.service';
import { TaskPicks, TaskSort, chipCounts, fitsPicks, hasPicks, readPicks } from './task-topic.rules';
import { QuickTask, QuickViewer, filesManagerOf, mayAttach, quickMoves, workersOf } from './task-quick.rules';
import {
  BoardTask, PIPELINE, REPORT_BOXES, boardOrder, columnOf, dueWhere, filterWhere, firstDueDay, inDays, inFilter, isBoardFilter, likeWord, namedPeople, taskWordWhere,
} from './task-board.rules';

export interface BoardQuery {
  /** The words typed above the page. */
  q?: string;
  from?: string;
  to?: string;
  filter?: string;
  /** One person's tasks, from a number on the Team page. */
  employeeId?: string;
  /** Employee ids, comma separated: the faces picked beside the list. */
  people?: string;
  /** A People → Master department: its tasks, or the lead person's when a task has none (#30). */
  department?: string;
  page?: string;
  pageSize?: string;
  /** Pipeline: how many cards of each column. */
  each?: string;
  /**
   * The chips above the list (owner, 2026-12-29): what the task is about (agency, customer, sales,
   * internal, others; task-topic.rules.ts) and what kind of work it is (the calendar's kinds,
   * task-category.rules.ts). One of each at most; none, or `all`, is every task.
   */
  topic?: string;
  kind?: string;
}

/** The picks of a query; an unknown one is refused, as an unknown filter is. */
function picksOf(q: Pick<BoardQuery, 'topic' | 'kind'>): TaskPicks {
  const { unknown, ...picks } = readPicks(q);
  if (unknown) throw new BadRequestException(unknown);
  return picks;
}

/**
 * Which tasks a list holds, and what the person looking may do on them.
 *
 *   board   Management › All tasks: the work handed out there (MGMT_TASKS) - managers all of it,
 *           anybody else the tasks they are on
 *   sales   Sales › Sales team tasks: every task of the sales team, whichever page made it - managers
 *           every seller's, a team leader their team's, a seller their own (common/work-visibility.ts)
 */
export type BoardKind = 'board' | 'sales';
interface Scope {
  kind: BoardKind;
  where: Prisma.TaskWhereInput[];
  viewer: QuickViewer;
  /** The faces beside the list are of these people only; null: everybody on the tasks. */
  among: Set<string> | null;
  level?: WorkVisibility;
}

/** The most tasks one calendar answer carries. Its figures are counted from every task. */
export const CALENDAR_ROWS = 800;
const MAX_WORDS = 8;
/** Our own key names, not anything typed. */
const REPORT_TEXT = Prisma.raw(REPORT_BOXES.map(([key]) => `report->>'${key}'`).join(', '));
const count = (v: string | undefined, fallback: number, max: number) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
};
const isManager = (user: RequestUser) => ['manager', 'super_admin', 'admin'].includes(user.role ?? user.activeRole ?? '');
const viewerOf = (user: RequestUser, manager: boolean, employeeId: string | null): QuickViewer => ({
  manager, employeeId, userId: user.id, filesManager: filesManagerOf(user),
});
/**
 * The columns the buttons are decided from (task-quick.rules.ts, task-edit.rules.ts). `type` too: an
 * auto-made task with a Management tag is not run through the report flow (task-edit.rules `managedIn`).
 */
const QUICK_SELECT = {
  id: true, status: true, type: true, assignedToId: true, assigneeIds: true, createdById: true, privateOwnerId: true,
  tag: true, helpRequestId: true, sourceType: true, sourceId: true, workflowInstanceId: true,
} as const;
/** How many rows' Comment is asked of the task page's rule at the same time. */
const ASKED_AT_ONCE = 8;

type QuickHit = QuickTask & { id: string; privateOwnerId?: string | null };
type Hit = BoardTask & {
  assignedToId: string; assigneeIds: string[]; createdById: string | null; privateOwnerId: string | null; type?: string | null;
  tag: string | null; helpRequestId: string | null; sourceType: string | null; sourceId: string | null; workflowInstanceId: string | null;
};

/** `fn` over the items, at most `n` at a time; the answers in the items' order. */
async function inTurns<T, R>(items: T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/**
 * The Management board found by words and days, and shown three ways. Which day a task belongs to,
 * what each filter holds and the order: task-board.rules.ts.
 *
 * Who sees what is the rule of the board's own list (ManagementService.list): managers the whole
 * board, anybody else the tasks they are on - and a task kept private from the person looking is in
 * no list, no figure and no search (task/task-private.rules.ts). The sales team's copy of the page
 * is the same search over the sales team's tasks (`BoardKind`).
 */
@Injectable()
export class TaskBoardService {
  constructor(
    private prisma: PrismaService, private management: ManagementService, private extras: TaskExtrasService,
    @Optional() private visibility?: WorkVisibilityService,
  ) {}

  private async scope(user: RequestUser, kind: BoardKind): Promise<Scope> {
    const seen = await seenBy(this.prisma, user.id);
    if (kind === 'sales') return this.salesScope(user, seen);
    const manager = isManager(user);
    const me = manager ? null : await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } });
    const where: Prisma.TaskWhereInput[] = [MGMT_TASKS, seen];
    if (!manager) where.push(me ? onTaskWhere(me.id) : { id: { in: [] } });
    return { kind, where, viewer: viewerOf(user, manager, me?.id ?? null), among: null };
  }

  /** The sales team as the person looking may see it: everybody, their team, or themselves. */
  private async salesScope(user: RequestUser, seen: Prisma.TaskWhereInput): Promise<Scope> {
    if (!this.visibility) throw new Error('WorkVisibilityService is needed for the sales team list');
    const level = await this.visibility.levelFor(user);
    const me = await this.visibility.employeeIdFor(user);
    // a team leader with no team set still has their own tasks
    const mine = level === 'company' ? null : level === 'team' ? ((await this.visibility.teamEmployeeIds(user)) ?? [me]) : [me];
    const ids = mine
      ? mine.filter((v): v is string => !!v)
      : (await this.prisma.employee.findMany({ where: { isActive: true, position: { in: [...SELLING_POSITIONS] as never } }, select: { id: true } })).map((e) => e.id);
    return {
      kind: 'sales', level,
      where: [seen, ids.length ? onAnyTaskWhere(ids) : { id: { in: [] } }],
      viewer: viewerOf(user, isManager(user), me), among: new Set(ids),
    };
  }

  /** Tasks with the word in a comment, or in the report handed in (a JSON column). */
  private async writtenOn(word: string): Promise<string[]> {
    const like = likeWord(word);
    const [comments, reports] = await Promise.all([
      this.prisma.taskComment.findMany({ where: { taskId: { not: null }, body: { contains: word, mode: 'insensitive' } }, select: { taskId: true }, distinct: ['taskId'] }),
      this.prisma.$queryRaw<{ id: string }[]>`SELECT id FROM tasks WHERE report IS NOT NULL AND concat_ws(' ', ${REPORT_TEXT}) ILIKE ${like}`,
    ]);
    return [...new Set([...comments.flatMap((c) => c.taskId ?? []), ...reports.map((r) => r.id)])];
  }

  /**
   * Every task of the search, in order. The lists are cut from this; the figures are its length.
   * `named`: the people the whole search names, whose tasks it then is (task-board.rules.ts `namedPeople`).
   * `sorts`: the kind and topic of each, when `sorted` asks for them - the chips are picked and counted
   * from them (task-topic.rules.ts). The chips' picks are not applied here: their counts need the rest.
   */
  private async hits(
    q: BoardQuery, access: Prisma.TaskWhereInput[], today: string, staff?: StaffEntry[], sorted = false,
  ): Promise<{ found: Hit[]; named: string[]; sorts: Map<string, TaskSort> }> {
    const filter = q.filter?.trim() || 'all';
    if (!isBoardFilter(filter)) throw new BadRequestException('Unknown filter');
    const from = q.from?.trim() || undefined;
    const to = q.to?.trim() || undefined;
    const range = dayRangeFilter(from, to, 'The dates');
    const words = searchWords(q.q).slice(0, MAX_WORDS);
    const and = [...access, filterWhere(filter)];
    if (q.employeeId?.trim()) and.push(onTaskWhere(q.employeeId.trim()));
    if (q.department?.trim()) and.push(departmentWhere(q.department.trim()));
    if (range) and.push(dueWhere(range));
    let named: string[] = [];
    if (words.length) {
      const among = staff ?? await staffDirectory(this.prisma);
      named = namedPeople(among, words);
      if (named.length) and.push(onAnyTaskWhere(named));
      else for (const w of words) and.push(taskWordWhere(w, { ...staffMatching(among, w), taskIds: await this.writtenOn(w) }, today));
    }
    const found = await this.prisma.task.findMany({
      where: { AND: and },
      select: { ...QUICK_SELECT, ...SORT_COLUMNS, dueDate: true, carryCount: true, doneAt: true, createdAt: true },
    });
    const kept = found.filter((t) => inFilter(t, filter, today) && inDays(firstDueDay(t), { from, to })).sort(boardOrder(today));
    return { found: kept, named, sorts: sorted ? await taskSorts(this.prisma, kept) : new Map() };
  }

  /**
   * The rows as the lists show them, with the quick buttons this person may press on each
   * (task-quick.rules.ts). On the sales team's list a team leader also reads tasks they are not on,
   * so whether they may write on one is the task page's own rule, asked of it.
   */
  private async rows(hits: Hit[], scope?: Scope, user?: RequestUser) {
    const rows = await this.extras.add(await this.management.rowsById(hits.map((t) => t.id)));
    if (!scope) return rows;
    return this.withActions(rows, hits, scope.viewer, scope.kind, user);
  }

  /**
   * What this person may press on each row: the quick moves, Comment and Attach. Comment is the task
   * page's own rule (ManagementService.mayOpen), asked only of the rows they are not on - and on the
   * board, whose rows are all theirs or a manager's, not at all. Asked a few at a time: a long list
   * must not take every database connection at once.
   */
  private async withActions<R extends { id: string }>(rows: R[], tasks: QuickHit[], viewer: QuickViewer, kind: BoardKind | null, user?: RequestUser) {
    const hit = new Map(tasks.map((t) => [t.id, t]));
    return inTurns(rows.filter((r) => hit.has(r.id)), ASKED_AT_ONCE, async (r) => {
      const t = hit.get(r.id)!;
      const onIt = viewer.manager || (!!viewer.employeeId && workersOf(t).includes(viewer.employeeId));
      return {
        ...r,
        quick: quickMoves(t, viewer),
        canComment: onIt || kind === 'board' || (!!user && await this.management.mayOpen(user, t)),
        canAttach: mayAttach(t, viewer),
      };
    });
  }

  /**
   * The same buttons on rows another list has already decided this person may see (owner, 2026-12-15:
   * "task cards on every Management page", 28): Home's urgent tasks, My task plan, Sellers' tasks.
   * It adds to those rows and never finds a task by itself; a row it cannot read is left as it was.
   */
  async quickFor<R extends { id: string }>(user: RequestUser, rows: R[]) {
    if (!rows.length) return [];
    const manager = isManager(user);
    const [tasks, me] = await Promise.all([
      this.prisma.task.findMany({ where: { id: { in: rows.map((r) => r.id) } }, select: QUICK_SELECT }),
      this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } }),
    ]);
    const done = new Map((await this.withActions(rows, tasks, viewerOf(user, manager, me?.id ?? null), null, user)).map((r) => [r.id, r]));
    return rows.map((r) => done.get(r.id) ?? r);
  }

  /** Everybody on these tasks, with how many each has: the faces beside the list, the most work first. */
  private async peopleOf(hits: Hit[], today: string, among?: Set<string> | null) {
    const by = new Map<string, { total: number; late: number }>();
    for (const t of hits) {
      const late = taskDaysOverdue(t, today) > 0 ? 1 : 0;
      for (const id of peopleOnTask(t, among ?? undefined)) {
        const n = by.get(id) ?? { total: 0, late: 0 };
        by.set(id, { total: n.total + 1, late: n.late + late });
      }
    }
    if (!by.size) return [];
    const staff = await this.prisma.employee.findMany({
      where: { id: { in: [...by.keys()] } }, select: { id: true, name: true, photoUrl: true, user: { select: { photoUrl: true } } },
    });
    return staff
      .map((e) => ({ id: e.id, name: e.name, photoUrl: e.photoUrl || e.user?.photoUrl || null, ...by.get(e.id)! }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  }

  /**
   * `all` is the search; `hits` the ones of the faces picked. The faces are always those of `all`, so a
   * second can be added. `focus`: the people picked or named by the search, whom each card shows first.
   * Both keep to the chips picked (topic, kind). `chips` counts each chip over the list as it would be
   * without the chips, the faces picked still on, so a chip says how many it would show
   * (task-topic.rules.ts `chipCounts`); `only` narrows that list, for the calendar's month.
   */
  private async board(user: RequestUser, q: BoardQuery, kind: BoardKind) {
    const picks = picksOf(q);
    const today = bangkokToday();
    const scope = await this.scope(user, kind);
    const { found, named, sorts } = await this.hits(q, scope.where, today, undefined, true);
    const picked = new Set((q.people ?? '').split(',').map((x) => x.trim()).filter(Boolean));
    const theirs = picked.size ? found.filter((t) => peopleOnTask(t, picked).length > 0) : found;
    const fits = (t: Hit) => fitsPicks(sorts.get(t.id), picks);
    return {
      today, scope, focus: [...new Set([...picked, ...named])],
      all: hasPicks(picks) ? found.filter(fits) : found,
      hits: hasPicks(picks) ? theirs.filter(fits) : theirs,
      chips: (only: (t: Hit) => boolean = () => true) => chipCounts(theirs.filter(only).map((t) => sorts.get(t.id)), picks),
    };
  }

  async list(user: RequestUser, q: BoardQuery, kind: BoardKind = 'board') {
    const { today, all, hits, scope, focus, chips } = await this.board(user, q, kind);
    const pageSize = count(q.pageSize, 25, 100);
    const last = Math.max(0, Math.ceil(hits.length / pageSize) - 1);
    const page = Math.min(Math.max(0, Number.parseInt(q.page ?? '0', 10) || 0), last);
    return {
      total: hits.length, page, pageSize, focus, ...(scope.level ? { level: scope.level } : {}), chips: chips(),
      people: await this.peopleOf(all, today, scope.among),
      rows: await this.rows(hits.slice(page * pageSize, (page + 1) * pageSize), scope, user),
    };
  }

  /** The tasks of the days the calendar shows. `undated` are those of the same search it has no square for. */
  async calendar(user: RequestUser, q: BoardQuery & { start?: string; end?: string }, kind: BoardKind = 'board') {
    const month = dayRangeFilter(q.start, q.end, 'The month');
    if (!month?.gte || !month.lt) throw new BadRequestException('Ask for the first and the last day the calendar shows.');
    if (month.lt.getTime() - month.gte.getTime() > 45 * 86_400_000) throw new BadRequestException('Ask for one month at a time.');
    const { today, all, hits, scope, focus, chips } = await this.board(user, q, kind);
    const shown = (t: Hit) => !!t.dueDate && inDays(firstDueDay(t), { from: q.start, to: q.end });
    const inMonth = hits.filter(shown);
    return {
      today, total: inMonth.length, undated: hits.filter((t) => !t.dueDate).length, focus, ...(scope.level ? { level: scope.level } : {}),
      // the month's: the chips count what the calendar would show
      chips: chips(shown),
      people: await this.peopleOf(all.filter(shown), today, scope.among),
      rows: await this.rows(inMonth.slice(0, CALENDAR_ROWS), scope, user),
    };
  }

  async pipeline(user: RequestUser, q: BoardQuery, kind: BoardKind = 'board') {
    const { today, all, hits, scope, focus, chips } = await this.board(user, q, kind);
    const each = count(q.each, 20, 200);
    const columns = PIPELINE.map((c) => ({ key: c.key, label: c.label, hits: hits.filter((t) => columnOf(t.status) === c.key) }));
    const rows = new Map((await this.rows(columns.flatMap((c) => c.hits.slice(0, each)), scope, user)).map((r) => [r.id, r]));
    return {
      total: hits.length, focus, ...(scope.level ? { level: scope.level } : {}), chips: chips(), people: await this.peopleOf(all, today, scope.among),
      columns: columns.map((c) => ({
        key: c.key, label: c.label, total: c.hits.length, late: c.hits.filter((t) => taskDaysOverdue(t, today) > 0).length,
        rows: c.hits.slice(0, each).flatMap((t) => rows.get(t.id) ?? []),
      })),
    };
  }

  /**
   * The first few of a search, and how many there are: Home. With the same buttons as the board's list,
   * and the board's chips: the picks narrow them, and each chip is counted as on the board.
   */
  async found(user: RequestUser, q: Pick<BoardQuery, 'q' | 'from' | 'to' | 'topic' | 'kind'>, staff: StaffEntry[], take: number) {
    const picks = picksOf(q);
    const scope = await this.scope(user, 'board');
    const { found: all, sorts } = await this.hits(q, scope.where, bangkokToday(), staff, true);
    const hits = hasPicks(picks) ? all.filter((t) => fitsPicks(sorts.get(t.id), picks)) : all;
    return {
      total: hits.length, chips: chipCounts(all.map((t) => sorts.get(t.id)), picks),
      rows: await this.rows(hits.slice(0, take), scope, user),
    };
  }

  /**
   * How many tasks each person has that were first due in these days, for the cards on Team. Counted
   * over the board as the card's other figures are, for the same roles; private tasks stay out.
   */
  async teamDays(user: RequestUser, q: Pick<BoardQuery, 'from' | 'to'>) {
    if (!q.from?.trim() && !q.to?.trim()) throw new BadRequestException('Choose the days');
    const today = bangkokToday();
    const { found: hits } = await this.hits({ from: q.from, to: q.to }, [MGMT_TASKS, await seenBy(this.prisma, user.id)], today);
    return (await this.peopleOf(hits, today)).map(({ id, total, late }) => ({ employeeId: id, total, late }));
  }
}
