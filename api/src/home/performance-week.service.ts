import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { seesEveryDeal, visibleDealWhere } from '../common/deal-visibility';
import { PLAN_WRITTEN_SELECT, planWritten } from '../common/written-report';
import { onTaskWhere } from '../task/task-people.rules';
import { taskLink } from '../notification/notify-templates';
import { reportHeadline } from './feed-describe.rules';
import { customerRecordTab } from './feed.rules';
import { labelFromKey } from './pretty-value';

const DAY = 86400000;

/** The five figures of the Home card, by the key the card has always read them under. */
export const WEEK_FIGURES = ['conversation', 'activity', 'newCustomer', 'deal', 'task'] as const;
export type WeekFigure = (typeof WEEK_FIGURES)[number];

/** A list is for reading; the total above it is always the whole count. */
export const WEEK_ROWS_CAP = 500;

export interface WeekRow {
  id: string;
  title: string;
  /** One line under the title: the note, the deal's stage, what was reported. */
  detail: string;
  /** Who wrote it or looks after it. Empty when the list is the reader's own. */
  who: string;
  at: Date;
  /** Null when the record it belongs to is gone. */
  link: string | null;
}

/**
 * "Your Performance This Week" on Home, and the records behind each figure (owner, 2026-12-07:
 * "fix this to be able to click and see data").
 *
 * The figure and its list read ONE `where`, built here, so a click can never open a different number
 * from the one that was clicked.
 *
 * Whose: activity and tasks are the reader's own. Notes, new customers and deals were counted over
 * the whole company for everybody. A list makes that a question of access as well as of wording, so
 * they follow the rule the customer and deal pages already have: managers and admins see everyone's,
 * anybody else only their own.
 *
 * Deals are the deals on the board (`Booking`). The figure used to count `customer_records` of kind
 * `deal`, the old per-customer Deal tab, so a week full of new deals read 0.
 */
@Injectable()
export class PerformanceWeekService {
  constructor(private prisma: PrismaService) {}

  private async scope(user: RequestUser) {
    const since = new Date(Date.now() - 7 * DAY);
    const everyone = seesEveryDeal(user);
    const emp = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } });
    // ownerIds / closerIds hold Employee ids; '__none__' = no employee record, sees none rather than all
    const me = emp?.id ?? '__none__';

    const conversation: Prisma.CustomerRecordWhereInput = {
      kind: 'conversation', createdAt: { gte: since }, ...(everyone ? {} : { createdById: user.id }),
    };
    const newCustomer: Prisma.CustomerLeadWhereInput = {
      createdAt: { gte: since },
      dataScope: { not: 'legacy' }, // an import of old records is not new customers; Customers leaves them out too
      ...(everyone ? {} : { OR: [{ ownerIds: { has: me } }, { closerIds: { has: me } }] }),
    };
    const activity: Prisma.VisitReportWhereInput = { createdAt: { gte: since }, visitPlan: { employeeId: me } };
    const task: Prisma.TaskWhereInput = { ...onTaskWhere(me), updatedAt: { gte: since } };
    // the deals the board shows them (owner, 2026-12-10: deals/deal-sight.ts, through deal-visibility)
    const deal = async (): Promise<Prisma.BookingWhereInput> => {
      const inSight = everyone ? null : await visibleDealWhere(this.prisma, user);
      return { createdAt: { gte: since }, deletedAt: null, dataScope: { not: 'legacy' }, ...(inSight ? { AND: [inSight] } : {}) };
    };
    return { everyone, conversation, newCustomer, activity, task, deal };
  }

  /** The card: five counts. */
  async counts(user: RequestUser): Promise<Record<WeekFigure, number>> {
    const s = await this.scope(user);
    const [conversation, activity, newCustomer, deal, task] = await Promise.all([
      this.prisma.customerRecord.count({ where: s.conversation }),
      this.prisma.visitReport.count({ where: s.activity }),
      this.prisma.customerLead.count({ where: s.newCustomer }),
      this.prisma.booking.count({ where: await s.deal() }),
      this.prisma.task.count({ where: s.task }),
    ]);
    return { conversation, activity, newCustomer, deal, task };
  }

  /** The records one figure counted, newest first. */
  async rows(user: RequestUser, figure: string): Promise<{ figure: WeekFigure; everyone: boolean; total: number; rows: WeekRow[] }> {
    if (!(WEEK_FIGURES as readonly string[]).includes(figure)) {
      throw new BadRequestException(`"${figure}" is not one of the week's figures`);
    }
    const key = figure as WeekFigure;
    const s = await this.scope(user);
    const take = WEEK_ROWS_CAP;

    if (key === 'conversation') {
      const [total, recs] = await Promise.all([
        this.prisma.customerRecord.count({ where: s.conversation }),
        this.prisma.customerRecord.findMany({
          where: s.conversation, orderBy: { createdAt: 'desc' }, take,
          select: { id: true, customerLeadId: true, data: true, createdById: true, createdAt: true },
        }),
      ]);
      const [leads, writers] = await Promise.all([
        this.prisma.customerLead.findMany({ where: { id: { in: uniq(recs.map((r) => r.customerLeadId)) } }, select: { id: true, name: true } }),
        this.userNames(recs.map((r) => r.createdById)),
      ]);
      const leadName = new Map(leads.map((l) => [l.id, l.name]));
      const tab = encodeURIComponent(customerRecordTab('conversation'));
      return {
        figure: key, everyone: s.everyone, total,
        rows: recs.map((r) => ({
          id: r.id,
          title: leadName.get(r.customerLeadId) ?? 'Customer no longer in the system',
          detail: noteText(r.data),
          who: s.everyone ? (r.createdById && writers.get(r.createdById)) || 'System' : '',
          at: r.createdAt,
          link: leadName.has(r.customerLeadId) ? `/customers/${r.customerLeadId}?tab=${tab}` : null,
        })),
      };
    }

    if (key === 'newCustomer') {
      const [total, leads] = await Promise.all([
        this.prisma.customerLead.count({ where: s.newCustomer }),
        this.prisma.customerLead.findMany({
          where: s.newCustomer, orderBy: { createdAt: 'desc' }, take,
          select: { id: true, name: true, leadType: true, onlineChannel: true, agencyName: true, interestedProjects: true, ownerIds: true, createdAt: true },
        }),
      ]);
      const ownerIds = uniq(leads.flatMap((l) => l.ownerIds));
      const owners = ownerIds.length
        ? await this.prisma.employee.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } })
        : [];
      const ownerName = new Map(owners.map((o) => [o.id, o.name]));
      return {
        figure: key, everyone: s.everyone, total,
        rows: leads.map((l) => ({
          id: l.id,
          title: l.name,
          detail: join([
            l.leadType ? labelFromKey(l.leadType) : null,
            l.onlineChannel ? labelFromKey(l.onlineChannel) : null,
            l.agencyName,
            l.interestedProjects.join(', '),
          ]),
          who: s.everyone ? l.ownerIds.map((id) => ownerName.get(id)).filter(Boolean).join(', ') || 'No seller yet' : '',
          at: l.createdAt,
          link: `/customers/${l.id}`,
        })),
      };
    }

    if (key === 'deal') {
      const where = await s.deal();
      const [total, deals, stages] = await Promise.all([
        this.prisma.booking.count({ where }),
        this.prisma.booking.findMany({
          where, orderBy: { createdAt: 'desc' }, take,
          select: { id: true, bookingNo: true, dealName: true, customerName: true, status: true, projectName: true, interestedProjects: true, unit: true, saleId: true, createdAt: true },
        }),
        this.prisma.dealStage.findMany({ select: { key: true, label: true } }),
      ]);
      const stage = new Map(stages.map((x) => [x.key, x.label]));
      const sellers = await this.userNames(deals.map((d) => d.saleId));
      return {
        figure: key, everyone: s.everyone, total,
        rows: deals.map((d) => ({
          id: d.id,
          title: d.dealName?.trim() || d.customerName?.trim() || d.bookingNo,
          detail: join([stage.get(d.status) ?? labelFromKey(d.status), d.projectName || d.interestedProjects.join(', '), d.unit]),
          who: s.everyone ? (d.saleId && sellers.get(d.saleId)) || 'No seller yet' : '',
          at: d.createdAt,
          link: `/deals?open=${d.id}`,
        })),
      };
    }

    if (key === 'activity') {
      const [total, reports] = await Promise.all([
        this.prisma.visitReport.count({ where: s.activity }),
        this.prisma.visitReport.findMany({
          where: s.activity, orderBy: { createdAt: 'desc' }, take,
          select: {
            ...PLAN_WRITTEN_SELECT.report.select, createdAt: true, visitPlanId: true,
            visitPlan: {
              select: {
                workflowTemplate: true, actionType: true, communicationType: true, plannedCommunicationType: true,
                communicationPlatform: true, communicationPlatformOther: true, agency: { select: { name: true } },
              },
            },
          },
        }),
      ]);
      return {
        figure: key, everyone: false, total,
        rows: reports.map((r) => ({
          id: r.id,
          title: r.visitPlan.agency?.name ?? reportHeadline(r.visitPlan),
          detail: join([reportHeadline(r.visitPlan), planWritten({ report: r })]),
          who: '',
          at: r.createdAt,
          link: `/visits/${r.visitPlanId}`,
        })),
      };
    }

    const [total, tasks] = await Promise.all([
      this.prisma.task.count({ where: s.task }),
      this.prisma.task.findMany({
        where: s.task, orderBy: { updatedAt: 'desc' }, take,
        select: { id: true, title: true, status: true, customerName: true, updatedAt: true, agency: { select: { name: true } } },
      }),
    ]);
    return {
      figure: key, everyone: false, total,
      rows: tasks.map((t) => ({
        id: t.id,
        title: t.title,
        detail: join([labelFromKey(t.status), t.agency?.name ?? t.customerName]),
        who: '',
        at: t.updatedAt,
        link: taskLink(t.id),
      })),
    };
  }

  private async userNames(ids: (string | null)[]): Promise<Map<string, string>> {
    const wanted = uniq(ids.filter((x): x is string => !!x));
    if (!wanted.length) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }
}

const uniq = (xs: string[]) => [...new Set(xs)];
const join = (xs: (string | null | undefined)[]) => xs.map((x) => x?.trim()).filter(Boolean).join(' · ');

/** A team note keeps its words in `note`; a logged conversation in `description` or its outcome. */
export function noteText(data: unknown): string {
  const d = (data ?? {}) as Record<string, unknown>;
  const text = [d.note, d.description, d.callOutcome, d.subject].find((x) => typeof x === 'string' && x.trim());
  return text ? String(text).trim() : join([d.conversationType as string, d.qualification as string]);
}
