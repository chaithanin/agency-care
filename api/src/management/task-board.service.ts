import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { bangkokToday, dayRangeFilter } from '../common/day-range';
import { StaffEntry, staffDirectory, staffMatching } from '../common/staff-search';
import { searchWords } from '../common/written-report';
import { taskDaysOverdue } from '../task/task-overdue.rules';
import { onTaskWhere, peopleOnTask } from '../task/task-people.rules';
import { seenBy } from '../task/task-private.rules';
import { MGMT_TASKS, ManagementService } from './management.service';
import { TaskExtrasService } from './task-extras.service';
import {
  BoardTask, PIPELINE, REPORT_BOXES, boardOrder, columnOf, dueWhere, filterWhere, firstDueDay, inDays, inFilter, isBoardFilter, likeWord, taskWordWhere,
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
  page?: string;
  pageSize?: string;
  /** Pipeline: how many cards of each column. */
  each?: string;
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

type Hit = BoardTask & { assignedToId: string; assigneeIds: string[] };

/**
 * The Management board found by words and days, and shown three ways. Which day a task belongs to,
 * what each filter holds and the order: task-board.rules.ts.
 *
 * Who sees what is the rule of the board's own list (ManagementService.list): managers the whole
 * board, anybody else the tasks they are on - and a task kept private from the person looking is in
 * no list, no figure and no search (task/task-private.rules.ts).
 */
@Injectable()
export class TaskBoardService {
  constructor(private prisma: PrismaService, private management: ManagementService, private extras: TaskExtrasService) {}

  private async access(user: RequestUser): Promise<Prisma.TaskWhereInput[]> {
    const and: Prisma.TaskWhereInput[] = [MGMT_TASKS, await seenBy(this.prisma, user.id)];
    if (!['manager', 'super_admin', 'admin'].includes(user.role ?? user.activeRole ?? '')) {
      const me = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } });
      and.push(me ? onTaskWhere(me.id) : { id: { in: [] } });
    }
    return and;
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

  /** Every task of the search, in order. The lists are cut from this; the figures are its length. */
  private async hits(q: BoardQuery, access: Prisma.TaskWhereInput[], today: string, staff?: StaffEntry[]): Promise<Hit[]> {
    const filter = q.filter?.trim() || 'all';
    if (!isBoardFilter(filter)) throw new BadRequestException('Unknown filter');
    const from = q.from?.trim() || undefined;
    const to = q.to?.trim() || undefined;
    const range = dayRangeFilter(from, to, 'The dates');
    const words = searchWords(q.q).slice(0, MAX_WORDS);
    const and = [...access, filterWhere(filter)];
    if (q.employeeId?.trim()) and.push(onTaskWhere(q.employeeId.trim()));
    if (range) and.push(dueWhere(range));
    if (words.length) {
      const among = staff ?? await staffDirectory(this.prisma);
      for (const w of words) and.push(taskWordWhere(w, { ...staffMatching(among, w), taskIds: await this.writtenOn(w) }, today));
    }
    const found = await this.prisma.task.findMany({
      where: { AND: and },
      select: { id: true, status: true, dueDate: true, carryCount: true, doneAt: true, createdAt: true, assignedToId: true, assigneeIds: true },
    });
    return found
      .filter((t) => inFilter(t, filter, today) && inDays(firstDueDay(t), { from, to }))
      .sort(boardOrder(today));
  }

  private async rows(hits: Hit[]) {
    return this.extras.add(await this.management.rowsById(hits.map((t) => t.id)));
  }

  /** Everybody on these tasks, with how many each has: the faces beside the list, the most work first. */
  private async peopleOf(hits: Hit[], today: string) {
    const by = new Map<string, { total: number; late: number }>();
    for (const t of hits) {
      const late = taskDaysOverdue(t, today) > 0 ? 1 : 0;
      for (const id of peopleOnTask(t)) {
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

  /** `all` is the search; `hits` the ones of the faces picked. The faces are always those of `all`, so a second can be added. */
  private async board(user: RequestUser, q: BoardQuery) {
    const today = bangkokToday();
    const all = await this.hits(q, await this.access(user), today);
    const picked = new Set((q.people ?? '').split(',').map((x) => x.trim()).filter(Boolean));
    return { today, all, hits: picked.size ? all.filter((t) => peopleOnTask(t, picked).length > 0) : all };
  }

  async list(user: RequestUser, q: BoardQuery) {
    const { today, all, hits } = await this.board(user, q);
    const pageSize = count(q.pageSize, 25, 100);
    const last = Math.max(0, Math.ceil(hits.length / pageSize) - 1);
    const page = Math.min(Math.max(0, Number.parseInt(q.page ?? '0', 10) || 0), last);
    return {
      total: hits.length, page, pageSize, people: await this.peopleOf(all, today),
      rows: await this.rows(hits.slice(page * pageSize, (page + 1) * pageSize)),
    };
  }

  /** The tasks of the days the calendar shows. `undated` are those of the same search it has no square for. */
  async calendar(user: RequestUser, q: BoardQuery & { start?: string; end?: string }) {
    const month = dayRangeFilter(q.start, q.end, 'The month');
    if (!month?.gte || !month.lt) throw new BadRequestException('Ask for the first and the last day the calendar shows.');
    if (month.lt.getTime() - month.gte.getTime() > 45 * 86_400_000) throw new BadRequestException('Ask for one month at a time.');
    const { today, all, hits } = await this.board(user, q);
    const shown = (t: Hit) => !!t.dueDate && inDays(firstDueDay(t), { from: q.start, to: q.end });
    const inMonth = hits.filter(shown);
    return {
      today, total: inMonth.length, undated: hits.filter((t) => !t.dueDate).length,
      people: await this.peopleOf(all.filter(shown), today),
      rows: await this.rows(inMonth.slice(0, CALENDAR_ROWS)),
    };
  }

  async pipeline(user: RequestUser, q: BoardQuery) {
    const { today, all, hits } = await this.board(user, q);
    const each = count(q.each, 20, 200);
    const columns = PIPELINE.map((c) => ({ key: c.key, label: c.label, hits: hits.filter((t) => columnOf(t.status) === c.key) }));
    const rows = new Map((await this.rows(columns.flatMap((c) => c.hits.slice(0, each)))).map((r) => [r.id, r]));
    return {
      total: hits.length, people: await this.peopleOf(all, today),
      columns: columns.map((c) => ({
        key: c.key, label: c.label, total: c.hits.length, late: c.hits.filter((t) => taskDaysOverdue(t, today) > 0).length,
        rows: c.hits.slice(0, each).flatMap((t) => rows.get(t.id) ?? []),
      })),
    };
  }

  /** The first few of a search, and how many there are: Home. */
  async found(user: RequestUser, q: Pick<BoardQuery, 'q' | 'from' | 'to'>, staff: StaffEntry[], take: number) {
    const hits = await this.hits(q, await this.access(user), bangkokToday(), staff);
    return { total: hits.length, rows: await this.rows(hits.slice(0, take)) };
  }

  /**
   * How many tasks each person has that were first due in these days, for the cards on Team. Counted
   * over the board as the card's other figures are, for the same roles; private tasks stay out.
   */
  async teamDays(user: RequestUser, q: Pick<BoardQuery, 'from' | 'to'>) {
    if (!q.from?.trim() && !q.to?.trim()) throw new BadRequestException('Choose the days');
    const today = bangkokToday();
    const hits = await this.hits({ from: q.from, to: q.to }, [MGMT_TASKS, await seenBy(this.prisma, user.id)], today);
    return (await this.peopleOf(hits, today)).map(({ id, total, late }) => ({ employeeId: id, total, late }));
  }
}
