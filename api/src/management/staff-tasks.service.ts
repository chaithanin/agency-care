import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { SELLING_POSITIONS, SUPPORT_MANAGER_POSITIONS } from '../common/positions';
import { ADMIN_ROLES } from '../common/role-access';
import { bangkokToday, businessInstants, dayRangeFilter, isDayString } from '../common/day-range';
import { WorkVisibilityService } from '../common/work-visibility';
import { CLOSED_TASK_STATUSES } from '../task/task-overdue.rules';
import { onAnyTaskWhere, peopleOnTask } from '../task/task-people.rules';
import { seenBy } from '../task/task-private.rules';
import { ManagementService } from './management.service';
import { SORT_COLUMNS, TaskExtrasService, taskSorts } from './task-extras.service';
import { TaskPicks, chipCounts, fitsPicks, readPicks } from './task-topic.rules';
import {
  Punctuality, STAFF_TASK_LISTS, StaffTaskCounts, StaffTaskList, StaffTaskState, addPunctuality, addTask, inList, noPunctuality, noTasks, staffTaskState,
} from './staff-tasks.rules';

/**
 * `group`: sellers (the default), management, or all - everybody active (owner, 2026-12-15, #30: "a
 * per-person task report"). `department`: only the people of that People → Master department.
 * `topic`, `kind`: the chips above the page (owner, 2026-12-29), as on the board (task-topic.rules.ts).
 */
export interface StaffTasksQuery {
  from?: string; to?: string; group?: string; employeeId?: string; list?: string; department?: string; topic?: string; kind?: string;
}

/** The chips picked; an unknown one is refused, as on the board. */
function picksOf(q: StaffTasksQuery): TaskPicks {
  const { unknown, ...picks } = readPicks(q);
  if (unknown) throw new BadRequestException(unknown);
  return picks;
}

/** The longest list one answer carries. The figures are counted from every task, not from the list. */
export const STAFF_TASK_ROWS = 500;

const SELLERS = { position: { in: [...SELLING_POSITIONS] as never } } satisfies Prisma.EmployeeWhereInput;
const MANAGEMENT = {
  OR: [
    { department: { code: 'MANAGEMENT' } },
    { position: { in: [...SUPPORT_MANAGER_POSITIONS] as never } },
    { user: { role: { in: [...ADMIN_ROLES] as never } } },
  ],
} satisfies Prisma.EmployeeWhereInput;

/**
 * Everybody's tasks by person and period, whichever page made them - the board (ManagementService)
 * holds only the work assigned there. Which task belongs to which days: staff-tasks.rules.ts.
 *
 * Management sees everybody; a team leader, their own team (common/work-visibility.ts). A task kept
 * private from the person looking is neither counted nor listed (task/task-private.rules.ts).
 */
@Injectable()
export class StaffTasksService {
  constructor(private prisma: PrismaService, private visibility: WorkVisibilityService, private management: ManagementService, private extras: TaskExtrasService) {}

  private rangeOf(q: StaffTasksQuery) {
    const today = bangkokToday();
    const from = q.from?.trim() || today;
    const to = q.to?.trim() || from;
    if (!isDayString(from) || !isDayString(to)) throw new BadRequestException('The dates must be real days, yyyy-mm-dd.');
    const keys = dayRangeFilter(from, to, 'The dates') as { gte: Date; lt: Date };
    if (keys.lt.getTime() - keys.gte.getTime() > 366 * 86_400_000) throw new BadRequestException('Choose at most one year.');
    return { today, from, to, keys, instants: businessInstants(keys) as { gte: Date; lt: Date } };
  }

  /** Who is counted: the group, narrowed to a department; never anybody this person may not see. */
  private async people(user: RequestUser, q: StaffTasksQuery) {
    const level = await this.visibility.levelFor(user);
    const mine = level === 'company' ? null
      : level === 'team' ? (await this.visibility.teamEmployeeIds(user)) ?? []
        : [await this.visibility.employeeIdFor(user)].filter(Boolean) as string[];
    const group = q.group === 'management' ? MANAGEMENT : q.group === 'all' ? {} : SELLERS;
    const department = q.department?.trim();
    return this.prisma.employee.findMany({
      where: { isActive: true, ...(mine ? { id: { in: mine } } : {}), ...group, ...(department ? { departmentId: department } : {}) },
      select: {
        id: true, name: true, nickname: true, code: true, position: true, photoUrl: true, jobPosition: { select: { name: true } }, user: { select: { photoUrl: true } },
        teamId: true, team: { select: { name: true } }, department: { select: { name: true } },
      },
      orderBy: { name: 'asc' },
    });
  }

  /** The tasks of these people that may belong to these days; `staffTaskState` then decides each one. */
  private async where(user: RequestUser, ids: string[], r: ReturnType<StaffTasksService['rangeOf']>): Promise<Prisma.TaskWhereInput> {
    return {
      AND: [
        await seenBy(this.prisma, user.id),
        onAnyTaskWhere(ids),
        {
          OR: [
            { status: 'done', doneAt: r.instants },
            { status: 'done', doneAt: null, dueDate: r.keys },
            // a late task was first due before the date it carries now
            { status: { notIn: [...CLOSED_TASK_STATUSES] }, OR: [{ dueDate: null }, { dueDate: { lt: r.keys.lt } }, { carryCount: { gt: 0 } }] },
          ],
        },
      ],
    };
  }

  /**
   * Each person's figures for the days, and all of them together; and each team's (owner, 2026-12-15,
   * #30: "team graphs") - a person's team is `Employee.teamId`, and a task shared inside one team is one
   * task of that team. Finished on time or late: staff-tasks.rules.ts `doneOnTime`.
   *
   * With a topic or a kind picked, only those tasks are counted; `chips` says how many tasks of these
   * days each chip holds, as the board counts its own (task-topic.rules.ts `chipCounts`).
   */
  async summary(user: RequestUser, q: StaffTasksQuery) {
    const picks = picksOf(q);
    const r = this.rangeOf(q);
    const people = await this.people(user, q);
    const ids = people.map((p) => p.id);
    const counts = new Map<string, StaffTaskCounts>(ids.map((id) => [id, noTasks()]));
    const kept = new Map<string, Punctuality>(ids.map((id) => [id, noPunctuality()]));
    const all = noTasks(); // a task two people share is one task here, and one for each of them
    const punctuality = noPunctuality();
    const teamOf = new Map(people.map((p) => [p.id, p.teamId ?? '']));
    const byTeam = new Map<string, StaffTaskCounts>([...new Set(teamOf.values())].map((k) => [k, noTasks()]));
    let chips = chipCounts([], picks);
    if (ids.length) {
      const among = new Set(ids);
      const tasks = await this.prisma.task.findMany({
        where: await this.where(user, ids, r),
        select: { assignedToId: true, assigneeIds: true, status: true, dueDate: true, carryCount: true, doneAt: true, ...SORT_COLUMNS },
      });
      const counted = tasks.flatMap((t) => { const state = staffTaskState(t, r.from, r.to, r.today); return state ? [{ t, state }] : []; });
      const sorts = await taskSorts(this.prisma, counted.map((x) => x.t));
      chips = chipCounts(counted.map((x) => sorts.get(x.t.id)), picks);
      for (const { t, state } of counted) {
        if (!fitsPicks(sorts.get(t.id), picks)) continue;
        addTask(all, state);
        if (state === 'completed') addPunctuality(punctuality, t);
        const on = peopleOnTask(t, among);
        for (const id of on) {
          addTask(counts.get(id)!, state);
          if (state === 'completed') addPunctuality(kept.get(id)!, t);
        }
        for (const team of new Set(on.map((id) => teamOf.get(id) ?? ''))) addTask(byTeam.get(team)!, state);
      }
    }
    const teamName = new Map(people.map((p) => [p.teamId ?? '', p.team?.name ?? null]));
    return {
      from: r.from, to: r.to, today: r.today, all, punctuality, chips,
      people: people.map((p) => ({
        employeeId: p.id, name: p.name, nickname: p.nickname, code: p.code,
        position: p.jobPosition?.name ?? p.position ?? null, photoUrl: p.photoUrl || p.user?.photoUrl || null,
        team: p.team?.name ?? null, department: p.department?.name ?? null,
        ...counts.get(p.id)!, onTime: kept.get(p.id)!.onTime, doneLate: kept.get(p.id)!.late,
      })),
      // the teams of the people counted, by name; the people with no team last
      teams: [...byTeam.entries()]
        .map(([teamId, c]) => ({ teamId: teamId || null, name: teamId ? teamName.get(teamId) || 'Team' : 'No team', people: people.filter((p) => (p.teamId ?? '') === teamId).length, ...c }))
        .sort((a, b) => Number(!a.teamId) - Number(!b.teamId) || a.name.localeCompare(b.name)),
    };
  }

  /**
   * The tasks behind one of those figures: of one person, or of everybody in the group. Kept to the
   * chips picked, so the list is as long as its figure; `chips` counts this list's tasks.
   */
  async list(user: RequestUser, q: StaffTasksQuery) {
    const picks = picksOf(q);
    const list = (q.list?.trim() || 'total') as StaffTaskList;
    if (!STAFF_TASK_LISTS.includes(list)) throw new BadRequestException('Ask for total, pending, overdue or completed.');
    const r = this.rangeOf(q);
    const people = await this.people(user, q);
    const ids = people.map((p) => p.id).filter((id) => !q.employeeId || id === q.employeeId);
    if (!ids.length) return { total: 0, rows: [] };
    const found = await this.prisma.task.findMany({
      where: await this.where(user, ids, r),
      select: { status: true, dueDate: true, carryCount: true, doneAt: true, ...SORT_COLUMNS },
    });
    const rank: Record<StaffTaskState, number> = { overdue: 0, pending: 1, completed: 2 };
    const time = (d: Date | null) => d?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const first = (t: (typeof found)[number]) => time(t.dueDate) - (t.carryCount ?? 0) * 86_400_000;
    const listed = found
      .map((t) => ({ t, state: staffTaskState(t, r.from, r.to, r.today) }))
      .filter((x): x is { t: (typeof found)[number]; state: StaffTaskState } => !!x.state && inList(x.state, list));
    const sorts = await taskSorts(this.prisma, listed.map((x) => x.t));
    const hits = listed
      .filter((x) => fitsPicks(sorts.get(x.t.id), picks))
      // what is late first, the longest late on top; then what is due next; then the newest finished
      .sort((a, b) => rank[a.state] - rank[b.state]
        || (a.state === 'completed' ? time(b.t.doneAt) - time(a.t.doneAt) : first(a.t) - first(b.t))
        || a.t.id.localeCompare(b.t.id));
    return {
      total: hits.length, chips: chipCounts(listed.map((x) => sorts.get(x.t.id)), picks),
      rows: await this.extras.add(await this.management.rowsById(hits.slice(0, STAFF_TASK_ROWS).map((x) => x.t.id))),
    };
  }
}
