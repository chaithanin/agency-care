import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { RequestUser } from '../common/current-user.decorator';
import { LIST_CAP } from '../common/capped-list';
import { bangkokToday } from '../common/day-range';
import { CLOSED_TASK_STATUSES } from '../task/task-overdue.rules';
import { seenBy } from '../task/task-private.rules';
import { DealsService, type BoardFilters } from './deals.service';
import { matchesMissingFilter, missingDealFields } from './deal-completeness';
import { activityContext, activityCut, activityEntries, activityReads, readActivityRows, type ActivityRows } from './deal-activity';
import {
  CALENDAR_CAP, type CalendarDeal, type CalendarItem, type Who,
  activityItems, appointmentItem, calendarMonth, capItems, countByKind, customerEventItem, customerTaskItem, customerTaskOpen,
  dealFollowUpItem, dealTaskItem, groupByDeal, isLatestVisit, mainDeals, mirrorsFollowUp, ownerDeal, visitPlanItem,
} from './deal-calendar.rules';

const uniq = (ids: (string | null | undefined)[]) => [...new Set(ids.filter((x): x is string => !!x))];

/**
 * The pipeline board as a month (owner, 2026-12-09, 57.jpg): on each Bangkok day, the plans,
 * follow-ups and activities of the deals the board shows with the same filters (deal-calendar.rules.ts).
 *
 * The deals are the board's own, read through `DealsService.boardRows` - its sight rule
 * (`dealsInSight`), the legacy filter, the start-date floor, the pipeline, its order and its cap - so
 * the calendar can only ever show a deal the board would. Everything else is read for those deals and
 * their customers only, within the month.
 *
 * A source that cannot be read leaves the others standing and is named in `missing`, as in the deal
 * dialog: a month with a hole in it must not look like a quiet month.
 */
@Injectable()
export class DealCalendarService {
  constructor(private readonly prisma: PrismaService, private readonly deals: DealsService) {}

  async month(user: RequestUser, f: BoardFilters & { month?: string }, now = new Date()) {
    const m = calendarMonth(f.month);
    if (!m) throw new BadRequestException('Choose a month as YYYY-MM, for example 2026-12.');
    const { month: _month, ...filters } = f;
    const today = bangkokToday(now);

    const { read } = await this.deals.boardRows(user, filters, { elsewhere: false });
    let rows = read.rows;
    // the board's one filter applied after its read ("Missing info"), by the same rule
    if (filters.missing) {
      const ids = uniq(rows.map((d) => d.leadId));
      const leads = ids.length
        ? await this.prisma.customerLead.findMany({ where: { id: { in: ids } }, select: { id: true, nationality: true, qualBudget: true } })
        : [];
      const lead = new Map(leads.map((l) => [l.id, l]));
      rows = rows.filter((d) => matchesMissingFilter(missingDealFields(d, d.leadId ? lead.get(d.leadId) : null), filters.missing!));
    }
    const answer = (items: CalendarItem[], cut: boolean, missing: string[]) => ({
      month: m.month, today, items, counts: countByKind(items),
      deals: rows.length,
      // the board's own cap: the board says the same above it
      truncated: read.truncated, cap: LIST_CAP.board,
      // the calendar's caps (CALENDAR_CAP): more happened this month than it shows
      cut, missing,
    });
    if (!rows.length) return answer([], false, []);

    const stages = await this.prisma.dealStage.findMany({ select: { key: true, isWon: true, isLost: true } });
    const closedStage = new Set(stages.filter((s) => s.isWon || s.isLost).map((s) => s.key));
    const deals: (CalendarDeal & { row: (typeof rows)[number] })[] = rows.map((d) => ({
      id: d.id, leadId: d.leadId, customerName: d.customerName, dealName: d.dealName, bookingNo: d.bookingNo,
      saleId: d.saleId, nextFollowUpAt: d.nextFollowUpAt, closed: closedStage.has(d.status) || !!d.soldAt, row: d,
    }));
    const dealIds = deals.map((d) => d.id);
    const leadIds = uniq(deals.map((d) => d.leadId));
    const byId = new Map(deals.map((d) => [d.id, d]));
    const onBoard = new Set(dealIds);
    const main = mainDeals(deals);
    const owner = (row: { bookingId?: string | null; leadId?: string | null }) => ownerDeal(row, onBoard, main);

    const { tally, read: safely } = activityReads();
    const take = CALENDAR_CAP.perSource;
    const leads = leadIds.length ? { in: leadIds } : null;
    const db = this.prisma as any; // groupBy's generated types do not survive a generic wrapper
    const seenTasks = await seenBy(this.prisma, user.id);
    const [appointments, plans, lastByDeal, lastByLead, records, tasks, done] = await Promise.all([
      safely('appointments', async () => (leads ? this.prisma.appointment.findMany({
        where: { deletedAt: null, leadId: leads, apptDate: m.days, status: { not: 'cancelled' } },
        select: { id: true, leadId: true, apptDate: true, startTime: true, status: true, postponeCount: true, meetingMode: true, projectName: true, saleId: true },
        orderBy: { startTime: 'asc' }, take,
      }) : [])),
      safely('next plans', () => this.prisma.officeVisit.findMany({
        where: { deletedAt: null, nextVisitDate: m.days, OR: [{ bookingId: { in: dealIds } }, ...(leads ? [{ leadId: leads }] : [])] },
        select: { id: true, bookingId: true, leadId: true, visitAt: true, nextVisitDate: true, nextVisitTime: true, nextPlanStatus: true, nextAction: true, saleId: true, createdById: true },
        orderBy: { nextVisitDate: 'asc' }, take,
      })),
      // the latest visit of each deal and customer, which decides whether a Next Plan is still owed
      safely<{ bookingId: string | null; _max: { visitAt: Date | null } }>('next plans', () => db.officeVisit.groupBy({
        by: ['bookingId'], where: { deletedAt: null, bookingId: { in: dealIds } }, _max: { visitAt: true },
      })),
      safely<{ leadId: string | null; _max: { visitAt: Date | null } }>('next plans', async () => (leads ? db.officeVisit.groupBy({
        by: ['leadId'], where: { deletedAt: null, leadId: leads }, _max: { visitAt: true },
      }) : [])),
      safely('customer tasks and appointments', async () => (leads ? this.prisma.customerRecord.findMany({
        where: { customerLeadId: leads, kind: { in: ['event', 'task'] }, dueDate: m.instants },
        select: { id: true, customerLeadId: true, kind: true, data: true, status: true, dueDate: true, createdById: true },
        orderBy: { dueDate: 'asc' }, take,
      }) : [])),
      safely('tasks', () => this.prisma.task.findMany({
        where: { dealId: { in: dealIds }, status: { notIn: [...CLOSED_TASK_STATUSES] }, dueDate: m.days, AND: [seenTasks] },
        select: { id: true, dealId: true, title: true, dueDate: true, dueTime: true, status: true, carryCount: true, type: true, assignedToId: true },
        orderBy: { dueDate: 'asc' }, take,
      })),
      readActivityRows(this.prisma, safely, { dealIds, leadIds, within: m.instants, take }),
    ]);

    // ── the names of the people the items are about ──
    const userIds = uniq([
      ...deals.map((d) => d.saleId), ...appointments.map((a) => a.saleId), ...plans.flatMap((v) => [v.saleId, v.createdById]), ...records.map((r) => r.createdById),
    ]);
    const employeeIds = uniq(tasks.map((t) => t.assignedToId));
    const [users, employees, ctx] = await Promise.all([
      safely('names', async () => (userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [])),
      safely('names', async () => (employeeIds.length ? this.prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, name: true, userId: true } }) : [])),
      activityContext(this.prisma, safely, done, rows, seenTasks),
    ]);
    const userName = new Map(users.map((u) => [u.id, u.name]));
    const person = (id: string | null | undefined): Who => (id && userName.has(id) ? { userId: id, name: userName.get(id)! } : null);
    const employee = new Map(employees.map((e) => [e.id, { userId: e.userId ?? null, name: e.name }]));
    const sellerOf = (d: CalendarDeal) => person(d.saleId);

    const items: CalendarItem[] = [];
    const dealOf = (id: string | null) => (id ? byId.get(id) ?? null : null);

    // plans
    for (const a of appointments) {
      const d = dealOf(owner({ leadId: a.leadId }));
      if (d) items.push(appointmentItem(a, d, person(a.saleId) ?? sellerOf(d), now));
    }
    const lastOnDeal = new Map(lastByDeal.flatMap((g) => (g.bookingId && g._max?.visitAt ? [[g.bookingId, g._max.visitAt] as const] : [])));
    const lastOnLead = new Map(lastByLead.flatMap((g) => (g.leadId && g._max?.visitAt ? [[g.leadId, g._max.visitAt] as const] : [])));
    for (const v of plans) {
      const d = dealOf(owner(v));
      // a cancelled plan is not a plan any more
      if (!d || !v.nextVisitDate || v.nextPlanStatus === 'cancelled') continue;
      items.push(visitPlanItem({ ...v, nextVisitDate: v.nextVisitDate }, d, person(v.saleId ?? v.createdById) ?? sellerOf(d), isLatestVisit(v, d, lastOnDeal, lastOnLead), now));
    }
    for (const r of records) {
      const d = dealOf(owner({ leadId: r.customerLeadId }));
      if (!d || !r.dueDate) continue;
      const who = person(r.createdById) ?? sellerOf(d);
      if (r.kind === 'event') items.push(customerEventItem({ ...r, dueDate: r.dueDate }, d, who));
      else if (customerTaskOpen(r.status)) items.push(customerTaskItem({ ...r, dueDate: r.dueDate }, d, who, today));
    }

    // follow-ups
    for (const d of deals) {
      const it = dealFollowUpItem(d, sellerOf(d), now);
      if (it) items.push(it);
    }
    for (const t of tasks) {
      const d = dealOf(t.dealId);
      if (!d || !t.dueDate || mirrorsFollowUp(t, d)) continue;
      items.push(dealTaskItem({ ...t, dueDate: t.dueDate }, d, employee.get(t.assignedToId) ?? sellerOf(d), today));
    }

    // activities: each deal's share of the month, through the deal dialog's own history
    const shares = {
      visits: groupByDeal(done.visits, (v) => owner(v)),
      logs: groupByDeal(done.logs, (l) => (l.entityId && onBoard.has(l.entityId) ? l.entityId : null)),
      reassigns: groupByDeal(done.reassigns, (l) => owner({ leadId: l.entityId })),
      followUps: groupByDeal(done.followUps, (x) => (onBoard.has(x.bookingId) ? x.bookingId : null)),
      records: groupByDeal(done.records, (r) => owner({ leadId: r.customerLeadId })),
      talks: groupByDeal(done.talks, (t) => owner({ leadId: t.customerLeadId })),
      calls: groupByDeal(done.calls, (c) => owner({ leadId: c.leadId })),
    };
    for (const d of deals) {
      const mine: ActivityRows = {
        visits: shares.visits.get(d.id) ?? [], logs: shares.logs.get(d.id) ?? [], reassigns: shares.reassigns.get(d.id) ?? [],
        followUps: shares.followUps.get(d.id) ?? [], records: shares.records.get(d.id) ?? [], talks: shares.talks.get(d.id) ?? [],
        calls: shares.calls.get(d.id) ?? [],
      };
      items.push(...activityItems(d, activityEntries(d.row, mine, ctx), m.instants));
    }

    const capped = capItems(items, CALENDAR_CAP.items);
    const sourceCut = activityCut(done, take) || [appointments, plans, records, tasks].some((r) => r.length >= take);
    return answer(capped.items, capped.cut || sourceCut, tally.missing);
  }
}
