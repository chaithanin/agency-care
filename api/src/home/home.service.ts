import { onTaskWhere } from '../task/task-people.rules';
import { Injectable, NotFoundException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { Prisma, TaskStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { businessDay, businessDayStart, businessInstants, dayRangeFilter, endOfDayExclusive, parseDayUTC } from '../common/day-range';
import { SOLD_UNITS_DEFINITION, describePeriod } from '../agency/sold-units.rules';
import { canViewTeamsOverview, rollUpTeams, totalsOf } from './teams-overview.rules';
import {
  FEED_RECORD_KINDS, checkinGpsLabel, customerRecordFacts, customerRecordLabel, customerRecordTab, officeVisitPurposeLabel, photoUrls,
} from './feed.rules';
import { labelFromKey, prettyValue } from './pretty-value';
import {
  activityKey, bangkokDay, feedKindOf, foldFeed, matrixFeedEntry, nextPlanPiece, planChange, reportHeadline, shortDay, taskPiece,
} from './feed-describe.rules';
import { FOLLOW_UP_SOURCE } from '../seller-follow-up/seller-follow-up.rules';
import {
  MediaRef, mergeFiles, mergePhotoKeys, officeVisitPhotoKeys, planFiles, planPhotoKey, taskMedia, uniqueRefs, type FeedFile,
} from './feed-media.rules';
import { photosOfPlans, type PlanForPhotos } from '../office-visit/visit-photos.rules';
import { readPlanPhotoRows } from '../office-visit/visit-photos.read';
import { SELLING_POSITIONS } from '../common/positions';
import { channelOfKind, channelOfRecord, channelText } from '../common/activity-channel';
import { physicalVisitWhere } from '../common/reporting-metrics';
import { NotificationService } from '../notification/notification.service';
import { overdueTaskWhere } from '../task/task-overdue.rules';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { PRIVATE_TASK_SELECT, maySeeTask, seenBy, taskViewer } from '../task/task-private.rules';
import { CustomerSightService, NOT_YOUR_AGENCY, NOT_YOUR_CUSTOMER } from '../common/customer-sight';
import { AssignSource, AssignedBy, Face, assignPeopleIds, assignedByOf, plansNeedingHistory } from './feed-assigned.rules';
import { dealSightWhere, officeVisitSightWhere, sightIds, sightService } from '../common/sight-ids';
import { respondIoHidden } from '../common/feature-flags';
import { workVisibility } from '../common/work-visibility';
import { mainSellerByAgency } from '../assignment/agency-sellers.rules';
import { readSellerRows } from '../assignment/agency-sellers';
import { LeadForm, ONLINE_DEFAULT_DAYS, OnlineRow, onlineCard, onlineFeedSql, onlineSourcesFor } from './feed-online.rules';
import { bookingFacts, changeFacts, factsOf, feedFrom, leadFacts, recordFacts, withoutEmptyFields } from './feed-facts.rules';
import { AUDIT_ENTITY, VISIT_FIELD_LABEL, auditTitle, namedFields, officeVisitContext, splitAuditChanges } from './feed-detail.rules';

const DAY = 86400000;

/** What the detail window reads of an office visit: its own card and an edit of it open the same. */
const OV_DETAIL_SELECT = {
  visitNo: true, visitAt: true, purpose: true, customerName: true, customerPhone: true,
  location: true, locationDetail: true, note: true, result: true, problemHelp: true, feedback: true,
  nextAction: true, nextPlanStatus: true, nextVisitDate: true, nextVisitTime: true,
  interestedProjects: true, interestedQuota: true,
  status: true, photos: true, customerKind: true, broughtCustomer: true, meetingMode: true,
  agencyId: true, saleId: true,
} as const;

/** "Assigned by" in a detail dialog: the person, "Themselves", "Automatically" or "AI"; nothing when unknown. */
const assignedLine = (by: AssignedBy | null): Record<string, string> => {
  if (!by) return {};
  const said: Record<AssignedBy['how'], string> = { person: by.name ?? '', self: 'Themselves', auto: 'Automatically', ai: 'AI' };
  return said[by.how] ? { 'Assigned by': said[by.how] } : {};
};

/** A plan's facts for "who assigned it" on its report, check-in and History cards (feed-assigned.rules.ts). */
const planAssign = (p: { id: string; createdById?: string | null; note?: string | null }, ownerUserId?: string | null): AssignSource =>
  ({ kind: 'plan', planId: p.id, createdById: p.createdById ?? null, note: p.note ?? null, ownerUserId: ownerUserId ?? null });

/** Who is reading the feed: enough of the signed-in account to know their sight. */
export type FeedViewer = Pick<RequestUser, 'id'> & Partial<Pick<RequestUser, 'role' | 'activeRole' | 'employeeId' | 'name'>>;

/** Each feed source's rows in a viewer's sight, keyed by the prefix of its feed id. */
interface FeedSight {
  cr: Prisma.CustomerRecordWhereInput;
  task: Prisma.TaskWhereInput;
  vr: Prisma.VisitReportWhereInput;
  ci: Prisma.VisitCheckinWhereInput;
  bk: Prisma.BookingWhereInput;
  ov: Prisma.OfficeVisitWhereInput;
  dep: Prisma.AgencyDepositWhereInput;
  au: Prisma.AuditLogWhereInput;
}

/** The refusal for a feed item about somebody else's customer or agency, by the kind of item. */
const NOT_YOUR_ACTIVITY = 'This activity is about a customer or an agency that is not yours.';
const FEED_REFUSAL: Record<string, string> = {
  cr: NOT_YOUR_CUSTOMER, bk: NOT_YOUR_CUSTOMER, ov: NOT_YOUR_CUSTOMER,
  vr: NOT_YOUR_AGENCY, ci: NOT_YOUR_AGENCY, dep: NOT_YOUR_AGENCY,
};

/**
 * Statuses that are NOT open work. `done` is finished; `cancelled` is a task somebody decided
 * would not be done, which is the opposite of being late — counting it as overdue tells a manager
 * to chase something that was called off.
 */
const OPEN_TASK_EXCLUDED: TaskStatus[] = ['done', 'cancelled'];

@Injectable()
export class HomeService {
  constructor(
    private prisma: PrismaService,
    private notif: NotificationService,
    private realtime: RealtimeGateway,
  ) {}

  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= sightService(this.prisma));
  }

  /**
   * What of each feed source this viewer may see (owner, 2026-12-10: "every seller can only see this
   * customer and agency list" — common/customer-sight.ts). `null` for a manager, who sees all of it.
   *
   * Anyone else sees their own work — what they (or, for a team lead, their team) did, were assigned
   * or are on — and the work of others about a customer or an agency in their sight. Announcements are
   * nobody's customer and are not limited here. The feed used to be the whole company's activity, with
   * every customer's and agency's name on it, for anybody signed in.
   *
   * The SAME filter lists the feed and decides whether one item opens (`assertFeedItem`), so a card on
   * the feed always opens and nothing off it does.
   */
  private async feedSight(viewer: FeedViewer): Promise<FeedSight | null> {
    const ids = await sightIds(this.prisma, await this.sight.sightFor(viewer));
    if (ids.all) return null;
    const { userIds, employeeIds, leadIds, agencyIds } = ids;
    return {
      cr: { OR: [{ createdById: { in: userIds } }, { customerLeadId: { in: leadIds } }] },
      task: {
        OR: [
          { assignedToId: { in: employeeIds } },
          { assigneeIds: { hasSome: employeeIds } },
          // a task keeps its creator as a User id or an Employee id (task-private.rules)
          { createdById: { in: [...userIds, ...employeeIds] } },
          { agencyId: { in: agencyIds } },
          { customerLeadId: { in: leadIds } },
        ],
      },
      vr: { visitPlan: { OR: [{ employeeId: { in: employeeIds } }, { agencyId: { in: agencyIds } }] } },
      ci: { OR: [{ employeeId: { in: employeeIds } }, { visitPlan: { agencyId: { in: agencyIds } } }] },
      bk: dealSightWhere(ids)!,
      ov: officeVisitSightWhere(ids)!,
      // a deposit is on a prospective agency; its person is the one it is assigned to
      dep: { lead: { assignedToId: { in: [...employeeIds, ...userIds] } } },
      au: {
        OR: [
          { userId: { in: userIds } },
          { entity: { in: ['agency', 'agency_matrix'] }, entityId: { in: agencyIds } },
          { entity: 'customer_lead', entityId: { in: leadIds } },
        ],
      },
    };
  }

  /**
   * Refuse one feed item outside the viewer's sight, with the same filter the feed lists by. An id
   * that does not exist at all is left to the caller's own "not found".
   */
  private async assertFeedItem(prefix: string, id: string, viewer: FeedViewer): Promise<void> {
    const tables: Record<string, string> = {
      cr: 'customerRecord', task: 'task', vr: 'visitReport', ci: 'visitCheckin',
      bk: 'booking', ov: 'officeVisit', dep: 'agencyDeposit', au: 'auditLog',
    };
    const table = tables[prefix];
    if (!table) return; // an announcement, or a kind with no loader
    const fs = await this.feedSight(viewer);
    if (!fs) return;
    const model = (this.prisma as unknown as Record<string, { findFirst(a: unknown): Promise<unknown> }>)[table];
    const seen = await model.findFirst({ where: { AND: [{ id }, fs[prefix as keyof FeedSight]] }, select: { id: true } });
    if (seen) return;
    const exists = await model.findFirst({ where: { id }, select: { id: true } });
    if (exists) throw new ForbiddenException(FEED_REFUSAL[prefix] ?? NOT_YOUR_ACTIVITY);
  }

  private async resolveEmployee(userId: string) {
    return this.prisma.employee.findFirst({ where: { userId }, select: { id: true, name: true, teamId: true } });
  }

  /** ข้อมูลที่ใช้ตัดสินว่าประกาศส่งถึง user คนนี้ไหม (ให้ตรงกับ AnnouncementService.matches) */
  private async announcementCtx(userId: string) {
    const [user, emp] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } }).catch(() => null),
      this.prisma.employee.findFirst({ where: { userId }, select: { position: true, teamId: true } }).catch(() => null),
    ]);
    return { userId, role: user?.role ?? '', position: emp?.position ?? null, teamId: emp?.teamId ?? null };
  }

  private announcementMatches(a: any, ctx: { userId: string; role: string; position?: string | null; teamId?: string | null }) {
    switch (a.audienceType) {
      case 'role':
        return (a.audienceRoles ?? []).some((r: string) => r === ctx.role || r === ctx.position);
      case 'team':
        return !!ctx.teamId && (a.audienceTeamIds ?? []).includes(ctx.teamId);
      case 'user':
        return (a.audienceUserIds ?? []).includes(ctx.userId);
      default:
        return true; // all
    }
  }

  /** Unified activity feed — aggregates recent events from customer records + tasks + visit reports. */
  async feed(viewer: FeedViewer, params: { type?: string; scope?: string; limit?: string; from?: string; to?: string; person?: string; source?: string }) {
    const userId = viewer.id;
    const emp = await this.resolveEmployee(userId);
    const limit = Math.min(500, Number(params.limit ?? 40));
    const type = params.type && params.type !== 'all' ? params.type : undefined;
    const posts: any[] = [];
    // One person's activity (owner, 2026-12-05: "search on the user name ... the data needs to
    // show"). Filtered inside each source's query, not afterwards: every source has its own `take`
    // cap, and a post-filter would leave a quiet person with an empty feed.
    const who = await this.feedPerson(params.person);
    const byUser = (col: string) => (who ? { [col]: who.userId } : {});
    const byEmp = (col: string) => (who ? { [col]: who.employeeId } : {});
    // ช่วงวันที่ — กรองตอนท้ายด้วย occurredAt เพราะแต่ละแหล่งใช้ชื่อคอลัมน์เวลาต่างกัน
    // A malformed date used to give NaN here, and every `ts > NaN` is false, so the feed came back
    // EMPTY — "no activity" rather than "that date could not be read". `dayRangeFilter` says so.
    // Every `occurredAt` below is a timestamp, so an asked day is its Bangkok instants (owner, 2026-11-19).
    const askedRange = businessInstants(dayRangeFilter(params.from, params.to, 'The feed date range'));
    const fromTs = askedRange?.gte?.getTime() ?? null;
    const toTsExcl = askedRange?.lt?.getTime() ?? null;

    // "Online leads" is its own view, never part of "All" (feed-online.rules.ts)
    if (type === 'online') return this.onlineFeed(viewer, { source: params.source, limit, range: askedRange, who });

    // the viewer's sight, applied inside each source's query (null = a manager, everything)
    const fs = await this.feedSight(viewer);
    // Where each card came in, and what was keyed in (feed-facts.rules.ts, owner 2026-12-26). While
    // respond.io is hidden its records still say the page they landed on, never "respond.io".
    const respondIo = !respondIoHidden();
    const from = (src: Parameters<typeof feedFrom>[0], who: Parameters<typeof feedFrom>[1] = {}) => feedFrom(src, { ...who, respondIo });

    // customer sub-records (conversation/deal/task/case/expense/quotation/...)
    if (!type || (FEED_RECORD_KINDS as readonly string[]).includes(type)) {
      // "All" used to read every record kind, so the Zoho / Meta import's own bookkeeping
      // (zoho_owner, zoho_interest, attribution, zoho_link, contact, address...) showed as
      // "System" activity that nobody did and that could not be opened (owner, 2026-12-05).
      const recs = await this.prisma.customerRecord.findMany({
        where: { kind: type ?? { in: [...FEED_RECORD_KINDS] }, ...byUser('createdById'), ...(fs ? { AND: [fs.cr] } : {}) },
        orderBy: { createdAt: 'desc' }, take: 200,
      });
      const leadIds = [...new Set(recs.map((r) => r.customerLeadId))];
      const leads = await this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, name: true } });
      const leadMap = new Map(leads.map((l) => [l.id, l.name]));
      const writerIds = [...new Set(recs.map((r) => r.createdById).filter((x): x is string => !!x))];
      const writers = writerIds.length
        ? await this.prisma.user.findMany({ where: { id: { in: writerIds } }, select: { id: true, name: true, photoUrl: true } })
        : [];
      const writerMap = new Map(writers.map((u) => [u.id, u]));
      for (const r of recs) {
        const d: any = r.data ?? {};
        const writer = r.createdById ? writerMap.get(r.createdById) : undefined;
        // #29 (owner, 2026-12-15): a General Note says how it was done - "General Note · conversation"
        // was the record's kind printed for a note written without one
        const channel = r.kind === 'conversation' ? channelOfRecord(d) : null;
        // what was written, without the "Buyer type: null." an outside writer leaves in it
        const text = withoutEmptyFields(d.description || d.note || '');
        posts.push({
          id: `cr-${r.id}`, type: r.kind,
          actor: writer?.name,
          actorPhoto: writer?.photoUrl ?? null,
          occurredAt: r.createdAt,
          ...(r.kind === 'conversation' ? { channel } : {}),
          // "Channel not recorded" was the headline of a note written with no channel: it said what
          // the note lacked, not what it was. The kind chip already says General Note.
          title: r.kind === 'conversation' ? (channel ? channelText(channel) : d.subject || d.conversationType || 'Wrote a note')
            : d.subject || d.dealName || d.conversationType || d.contractName || d.eventName || r.kind,
          customerName: leadMap.get(r.customerLeadId) ?? '',
          description: text,
          status: r.status ?? undefined,
          from: from({ kind: 'record', recordKind: r.kind, marks: { followUpReport: d.followUpReport, imported: d.imported } }, { actor: writer?.name, text: d.description || d.note }),
          facts: recordFacts(r.kind, d),
        });
      }
    }

    // tasks (assigned / completed)
    if (!type || ['task', 'activity'].includes(type)) {
      const tasks = await this.prisma.task.findMany({
        where: {
          AND: [await seenBy(this.prisma, userId), ...(fs ? [fs.task] : [])],
          ...(who ? { OR: [{ assignedToId: who.employeeId }, { assigneeIds: { has: who.employeeId } }, { createdById: who.userId }] } : {}),
        },
        orderBy: { updatedAt: 'desc' }, take: 100,
        include: {
          agency: { select: { name: true } },
          // Employee ไม่มีรูป ต้องดึงผ่าน user ที่ผูกไว้
          assignedTo: { select: { name: true, userId: true, user: { select: { photoUrl: true } } } },
        },
      });
      // An open task a report's follow-up made belongs to the activity that report was on: its follow-up
      // row says which (one read). Done ones carry their plan already (taskPiece).
      const fuIds = [...new Set(tasks.filter((t) => t.type === 'auto' && t.status !== 'done' && t.sourceType === FOLLOW_UP_SOURCE && t.sourceId)
        .map((t) => t.sourceId as string))];
      const origins = fuIds.length
        ? await Promise.resolve()
          .then(() => this.prisma.sellerFollowUp.findMany({ where: { id: { in: fuIds } }, select: { id: true, originType: true, originId: true } }))
          .catch(() => [] as { id: string; originType: string; originId: string }[])
        : [];
      const originOf = new Map(origins.map((o) => [o.id, o]));
      for (const t of tasks) {
        // one save of a report closes one task and makes another: they are pieces of that activity's card
        const origin = t.sourceType === FOLLOW_UP_SOURCE && t.sourceId ? originOf.get(t.sourceId) : null;
        const piece = taskPiece(t, t.assignedTo?.userId, origin);
        posts.push({
          id: `task-${t.id}`, type: t.status === 'done' ? 'task_completed' : 'assigned',
          occurredAt: t.doneAt ?? t.updatedAt,
          channel: t.channel ?? null, // #29: null on a task reported before it was asked
          actor: t.assignedTo?.name,
          actorPhoto: t.assignedTo?.user?.photoUrl ?? null,
          title: t.title,
          customerName: t.agency?.name ?? t.customerName ?? '',
          description: t.description ?? '',
          status: t.status,
          from: from({ kind: 'task', sourceType: t.sourceType, type: t.type }, { actor: t.assignedTo?.name }),
          facts: factsOf([['Due', t.dueDate], ['Priority', t.priority === 'medium' ? null : t.priority]]),
          // who handed it out, answered for the cards shown (feed-assigned.rules.ts)
          assign: { kind: 'task', type: t.type, createdById: t.createdById, assignedToId: t.assignedToId, assigneeUserId: t.assignedTo?.userId ?? null } satisfies AssignSource,
          ...(piece ?? {}),
          // its own files, its plan's, and the photos of the activity a follow-up came from (feed-media.rules.ts)
          media: [
            { kind: 'task', id: t.id },
            ...(t.visitPlanId ? [{ kind: 'plan' as const, id: t.visitPlanId }] : []),
            ...(origin?.originType === 'visit_plan' ? [{ kind: 'plan' as const, id: origin.originId }]
              : origin?.originType === 'office_visit' ? [{ kind: 'office_visit' as const, id: origin.originId }] : []),
          ] satisfies MediaRef[],
        });
      }
    }

    // visit reports (activity)
    if (!type || ['activity', 'call', 'text'].includes(type)) {
      const reports = await this.prisma.visitReport.findMany({
        where: { summary: { not: null }, ...(who ? { visitPlan: { employeeId: who.employeeId } } : {}), ...(fs ? { AND: [fs.vr] } : {}) },
        orderBy: { createdAt: 'desc' }, take: 60,
        include: {
          visitPlan: {
            include: {
              agency: { select: { name: true } },
              employee: { select: { name: true, userId: true, user: { select: { photoUrl: true } } } },
            },
          },
        },
      });
      for (const r of reports) {
        // The plan knows what this was — a Call / Text report is not a visit to the office, and once
        // recorded, a call is not a text either (owner, 2026-11-26: "split it for 2 activities").
        const kind = feedKindOf(r.visitPlan);
        const recipient = (r as { recipientName?: string | null }).recipientName?.trim();
        posts.push({
          id: `vr-${r.id}`, type: 'activity',
          kind: kind.kind, kindLabel: kind.label, channel: channelOfKind(kind.kind),
          occurredAt: r.createdAt,
          actor: r.visitPlan?.employee?.name,
          actorPhoto: r.visitPlan?.employee?.user?.photoUrl ?? null,
          title: reportHeadline(r.visitPlan),
          customerName: r.visitPlan?.agency?.name ?? '',
          description: [recipient ? `Spoke with ${recipient}` : null, r.summary].filter(Boolean).join(' · '),
          from: from({ kind: 'report' }),
          facts: factsOf([
            ['Interest level', r.interestLevel], ['Purposes', r.purposes], ['New leads', r.newLeads || null],
            ['Conversation', r.conversation], ['Problems', r.problems], ['Action plan', r.actionPlan], ['Next visit', r.nextVisitDate],
          ], 5),
          ...(r.visitPlan ? { assign: planAssign(r.visitPlan, r.visitPlan.employee?.userId) } : {}),
          ...((r.visitPlanId ?? r.visitPlan?.id) ? { media: [{ kind: 'plan', id: (r.visitPlanId ?? r.visitPlan?.id) as string }] satisfies MediaRef[] } : {}),
          // the card the plan's edits, its next plan and its tasks of the same save fold into (foldFeed)
          ...((r.visitPlanId ?? r.visitPlan?.id)
            ? { foldKey: activityKey(r.visitPlan?.employee?.userId, (r.visitPlanId ?? r.visitPlan?.id) as string, r.createdAt), part: 'report' }
            : {}),
        });
      }
    }

    // bookings (จองห้อง) — เชื่อมข้อมูลจาก /bookings มาแสดงใน feed
    if (!type || ['booking'].includes(type)) {
      const bookings = await this.prisma.booking.findMany({
        // ดีลที่ลบแล้ว + ข้อมูล legacy ที่ import เข้ามา ต้องไม่ขึ้น feed (ให้ตรงกับ /deals)
        where: { deletedAt: null, dataScope: { not: 'legacy' }, ...byUser('saleId'), ...(fs ? { AND: [fs.bk] } : {}) },
        orderBy: { createdAt: 'desc' }, take: 50,
      });
      const agIds = [...new Set(bookings.map((b) => b.agencyId).filter(Boolean) as string[])];
      const saleIds = [...new Set(bookings.map((b) => b.saleId).filter(Boolean) as string[])];
      const projIds = [...new Set(bookings.map((b) => b.projectId).filter(Boolean) as string[])];
      const [ags, sales, projs] = await Promise.all([
        agIds.length ? this.prisma.agency.findMany({ where: { id: { in: agIds } }, select: { id: true, name: true } }) : [],
        saleIds.length ? this.prisma.user.findMany({ where: { id: { in: saleIds } }, select: { id: true, name: true, photoUrl: true } }) : [],
        projIds.length ? this.prisma.project.findMany({ where: { id: { in: projIds } }, select: { id: true, name: true } }).catch(() => []) : [],
      ]);
      const agMap = new Map(ags.map((a) => [a.id, a.name]));
      const saleMap = new Map(sales.map((s) => [s.id, s.name]));
      const salePhoto = new Map(sales.map((s) => [s.id, s.photoUrl]));
      const projMap = new Map((projs as { id: string; name: string }[]).map((x) => [x.id, x.name]));
      for (const b of bookings) {
        const project = (b.projectId ? projMap.get(b.projectId) : undefined) ?? b.projectName ?? null;
        const actor = b.saleId ? saleMap.get(b.saleId) : undefined;
        const agencyName = b.agencyId ? agMap.get(b.agencyId) : undefined;
        posts.push({
          id: `bk-${b.id}`, type: 'booking', occurredAt: b.createdAt,
          actor,
          actorPhoto: b.saleId ? salePhoto.get(b.saleId) ?? null : null,
          // the project is the news; "Booking · open" repeated the status chip under it
          title: project ? `Booking · ${project}` : `Booking · ${b.status}`,
          // the agency, else the customer: the project is in the title already
          customerName: agencyName ?? b.customerName ?? project ?? '',
          // the unit, the price and the viewing day are facts now; nothing is said twice
          description: '',
          status: b.status,
          from: from({ kind: 'booking', dataSource: b.dataSource }, { actor }),
          facts: bookingFacts({ ...b, projectName: project }, [...(project ? ['project' as const] : []), ...(agencyName ? [] : ['customer' as const])]),
        });
      }
    }

    // deposits (เงินจอง) — เชื่อมข้อมูลจาก /deposits มาแสดงใน feed
    // a deposit names no person, so it has no place in one person's feed
    if (!who && (!type || ['deposit'].includes(type))) {
      const deposits = await this.prisma.agencyDeposit.findMany({
        ...(fs ? { where: fs.dep } : {}),
        orderBy: { createdAt: 'desc' }, take: 50,
        include: { lead: { select: { agencyName: true } } },
      });
      for (const d of deposits) {
        posts.push({
          id: `dep-${d.id}`, type: 'deposit', occurredAt: d.createdAt,
          title: `Deposit · ${d.depositStatus}`,
          customerName: d.lead?.agencyName ?? '',
          description: `THB ${Number(d.depositAmount).toLocaleString()}${d.paymentMethod ? ' · ' + d.paymentMethod : ''}`,
          status: d.depositStatus,
          from: from({ kind: 'deposit' }),
        });
      }
    }

    // office visits (ลูกค้าเข้าออฟฟิศ — Walk-in/นัดหมาย/ชำระเงิน/เอกสาร/ติดตามงาน)
    if (!type || ['office_visit', 'visit'].includes(type)) {
      const ovs = await this.prisma.officeVisit.findMany({
        where: {
          deletedAt: null,
          ...(who ? { OR: [{ saleId: who.userId }, { saleIds: { has: who.userId } }, { createdById: who.userId }] } : {}),
          ...(fs ? { AND: [fs.ov] } : {}),
        },
        orderBy: { visitAt: 'desc' }, take: 50,
      }).catch(() => [] as any[]);
      const agIds = [...new Set(ovs.map((o) => o.agencyId).filter(Boolean) as string[])];
      const saleIds = [...new Set(ovs.map((o) => o.saleId).filter(Boolean) as string[])];
      const [ags, sales] = await Promise.all([
        agIds.length ? this.prisma.agency.findMany({ where: { id: { in: agIds } }, select: { id: true, name: true } }) : [],
        saleIds.length ? this.prisma.user.findMany({ where: { id: { in: saleIds } }, select: { id: true, name: true, photoUrl: true } }) : [],
      ]);
      const agMap = new Map(ags.map((a) => [a.id, a.name]));
      const saleMap = new Map(sales.map((s) => [s.id, s.name]));
      const salePhoto = new Map(sales.map((s) => [s.id, s.photoUrl]));
      for (const o of ovs as any[]) {
        // the form's public photos and the Visits page's private ones (feed-media.rules.ts)
        const photos = officeVisitPhotoKeys(o.id, o.photos);
        posts.push({
          id: `ov-${o.id}`, type: 'office_visit', occurredAt: o.visitAt, channel: 'meet',
          actor: o.saleId ? saleMap.get(o.saleId) : undefined,
          actorPhoto: o.saleId ? salePhoto.get(o.saleId) ?? null : null,
          title: `Office visit · ${officeVisitPurposeLabel(o.purpose) || '—'}`,
          customerName: o.customerName ?? (o.agencyId ? agMap.get(o.agencyId) : '') ?? '',
          // the photos themselves go in the feed now, so the description no longer counts them
          description: [o.agencyId ? agMap.get(o.agencyId) : null, o.note].filter(Boolean).join(' · '),
          status: o.status,
          photos,
          photoCount: photos.length,
          from: from({ kind: 'office_visit' }, { actor: o.saleId ? saleMap.get(o.saleId) : null }),
          facts: factsOf([
            ['Where', [o.location, o.locationDetail].filter(Boolean).join(' · ')], ['Met how', o.meetingMode],
            ['Brought', o.broughtCustomer], ['Result', o.result], ['Next action', o.nextAction], ['Next visit', o.nextVisitDate],
          ], 5),
        });
      }
    }

    // Agency / Appointment / Plan activity (add / edit / delete) — everything sale/closer do in the system (from audit log)
    if (!type || ['agency', 'appointment', 'plan', 'activity', 'call', 'text'].includes(type)) {
      const entWhere = type
        ? { entity: type === 'plan' ? { in: ['visit_plan', 'plans'] } : ['call', 'text'].includes(type) ? { in: ['visit_plan', 'agency_matrix'] } : type === 'activity' ? { in: ['activity', 'agency_matrix'] } : type }
        // agency_matrix: ticks made in the Agency Matrix (owner, 2026-12-01) - see matrixFeedEntry
        : { entity: { in: ['agency', 'appointment', 'booking', 'office_visit', 'customer_lead', 'visit_plan', 'plans', 'agency_location', 'agency_matrix'] } };
      const audits = await this.prisma.auditLog.findMany({
        where: { ...(entWhere as any), ...byUser('userId'), ...(fs ? { AND: [fs.au] } : {}) },
        orderBy: { createdAt: 'desc' }, take: 150,
        include: { user: { select: { name: true, photoUrl: true } } },
      }).catch(() => [] as any[]);
      // an agency_matrix row is keyed by the agency's id too
      const agIds = [...new Set(audits.filter((a) => a.entity === 'agency' || a.entity === 'agency_matrix').map((a) => a.entityId).filter(Boolean) as string[])];
      const ags = agIds.length ? await this.prisma.agency.findMany({ where: { id: { in: agIds } }, select: { id: true, name: true } }) : [];
      const agMap = new Map(ags.map((a) => [a.id, a.name]));
      // A plan's audit rows carry only what changed — `{ changes: ['checklist'], checklist }` — so
      // the agency, the date and the kind come from the plan itself. A bulk-create row keys on an
      // agency or an employee id instead; that simply finds no plan and falls back to its metadata.
      const planIds = [...new Set(audits.filter((a) => a.entity === 'visit_plan').map((a) => a.entityId).filter(Boolean) as string[])];
      const plans = planIds.length ? await this.prisma.visitPlan.findMany({
        where: { id: { in: planIds } },
        select: {
          id: true, planDate: true, workflowTemplate: true, actionType: true,
          communicationType: true, plannedCommunicationType: true, communicationPlatform: true, communicationPlatformOther: true,
          agency: { select: { name: true } },
          // who made it (feed-assigned.rules.ts)
          createdById: true, note: true, employee: { select: { userId: true } },
        },
      }).catch(() => [] as any[]) : [];
      const planMap = new Map((plans as any[]).map((p) => [p.id, p]));
      // Office visit edits carry `{ changes: [...] }` and no name either — 32 of the first 200 live
      // rows read "edited Office visit" with nothing after it. The visit itself knows who came.
      const ovIds = [...new Set(audits.filter((a) => a.entity === 'office_visit').map((a) => a.entityId).filter(Boolean) as string[])];
      const ovs = ovIds.length ? await this.prisma.officeVisit.findMany({
        where: { id: { in: ovIds } }, select: { id: true, customerName: true, agencyId: true, purpose: true, visitAt: true, photos: true },
      }).catch(() => [] as any[]) : [];
      const ovAgIds = [...new Set((ovs as any[]).map((o) => o.agencyId).filter(Boolean) as string[])];
      const ovAgs = ovAgIds.length ? await this.prisma.agency.findMany({ where: { id: { in: ovAgIds } }, select: { id: true, name: true } }) : [];
      const ovAgMap = new Map(ovAgs.map((x) => [x.id, x.name]));
      const ovMap = new Map((ovs as any[]).map((o) => [o.id, o]));
      // "Added a customer" named nobody: a customer's audit row keeps only what changed. The
      // customer knows their name and what they were registered with (owner, 2026-12-26).
      const leadIds = [...new Set(audits.filter((a) => a.entity === 'customer_lead').map((a) => a.entityId).filter(Boolean) as string[])];
      const auLeads = leadIds.length ? await this.prisma.customerLead.findMany({
        where: { id: { in: leadIds } },
        select: { id: true, name: true, phone: true, mobile: true, email: true, interestedIn: true, qualProject: true, qualBudget: true,
          qualUnitType: true, qualPurpose: true, qualTimeline: true, source: true, onlineChannel: true, leadType: true,
          nationality: true, languageTag: true, agencyName: true, note: true, dataSource: true },
      }).catch(() => [] as any[]) : [];
      const leadById = new Map((auLeads as any[]).map((l) => [l.id, l]));
      for (const a of audits as any[]) {
        const meta: any = a.metadata ?? {};
        if (a.entity === 'agency_matrix') {
          const m = matrixFeedEntry(meta);
          if (!m) continue; // written by an appointment, not by a person in the Matrix
          posts.push({
            id: `au-${a.id}`, type: 'agency_matrix', kind: m.kind, kindLabel: m.label,
            occurredAt: a.createdAt,
            actor: a.user?.name,
            actorPhoto: a.user?.photoUrl ?? null,
            title: m.title,
            customerName: (a.entityId ? agMap.get(a.entityId) : undefined) ?? '',
            description: [m.day ? `For ${shortDay(m.day) ?? m.day}` : '', meta.reason ? `Reason: ${meta.reason}` : ''].filter(Boolean).join(' · '),
            status: meta.status,
            from: from({ kind: 'audit', entity: 'agency_matrix' }, { actor: a.user?.name }),
            // the same tick changed several times on one day is one card
            foldKey: `agency_matrix|${a.userId ?? ''}|${a.entityId ?? ''}|${m.kind}|${bangkokDay(a.createdAt)}`, changeKey: m.title, foldNoun: `${m.label} mark`,
          });
          continue;
        }
        if (a.entity === 'visit_plan') {
          const plan = a.entityId ? planMap.get(a.entityId) : undefined;
          const kind = plan
            ? feedKindOf(plan)
            : feedKindOf({ actionType: meta.after?.actionType ?? null });
          // "Call plan" / "Text plan" — not "Plan to call plan" (the chip already says planned or done).
          const noun = `${kind.noun} plan`;
          const change = planChange(a.action, meta, noun);
          const day = shortDay(plan?.planDate);
          // the next plan a report's follow-up made is a piece of the activity it follows, not news of its own
          const nextPlan = nextPlanPiece(a.action, meta, a.userId, a.createdAt, noun, plan?.planDate);
          posts.push({
            id: `au-${a.id}`, type: 'visit_plan', kind: kind.kind, kindLabel: kind.label,
            occurredAt: a.createdAt,
            actor: a.user?.name,
            actorPhoto: a.user?.photoUrl ?? null,
            title: change.text,
            customerName: plan?.agency?.name ?? meta.after?.agency ?? meta.agencyName ?? '',
            // a create already says the date in its title
            description: a.action !== 'create' && day ? `Plan date: ${day}` : '',
            from: from({ kind: 'audit', entity: 'visit_plan' }, { actor: a.user?.name }),
            facts: a.action === 'update'
              ? changeFacts(Array.isArray(meta.changes) ? meta.changes : [], meta.before ?? {}, { ...meta, ...(meta.after ?? {}) }, (k) => this.fieldLabel(k), (v) => this.pretty(v), 3)
              : factsOf([['Note', plan?.note]]),
            // One person's edits to one plan on one day are one card, with that plan's report (see foldFeed).
            ...(nextPlan
              ? { ...nextPlan, foldNoun: noun }
              : a.action === 'update' && a.entityId
                ? { foldKey: activityKey(a.userId, a.entityId, a.createdAt), changeKey: change.key, foldNoun: noun, part: 'edit' }
                : {}),
            ...(plan ? { assign: planAssign(plan, plan.employee?.userId) } : {}),
            ...(a.entityId && a.action !== 'delete' ? { media: [{ kind: 'plan', id: a.entityId }] satisfies MediaRef[] } : {}),
          });
          continue;
        }
        const ov = a.entity === 'office_visit' && a.entityId ? ovMap.get(a.entityId) : undefined;
        const ovAgency = ov?.agencyId ? ovAgMap.get(ov.agencyId) : undefined;
        const lead = a.entity === 'customer_lead' && a.entityId ? leadById.get(a.entityId) : undefined;
        const name = a.entity === 'agency'
          ? (a.entityId ? agMap.get(a.entityId) : undefined)
          : ov
            ? [ov.customerName, ovAgency].filter(Boolean).join(' · ')
            : (meta.agencyName || meta.customerName || lead?.name || meta.apptNo || '');
        const changes: string[] = Array.isArray(meta.changes) ? meta.changes : [];
        const noun = String(AUDIT_ENTITY[a.entity] ?? a.entity.replace(/_/g, ' ')).toLowerCase();
        const changedLine = changes.length ? `Changed ${changes.map((c) => labelFromKey(c).toLowerCase()).join(', ')}` : '';
        // a new customer: what they were registered with; an edit: what it was and what it is now
        const auFacts = a.action === 'create' && lead
          ? leadFacts(lead)
          : a.action === 'update'
            ? changeFacts(changes, meta.before ?? {}, { ...meta, ...(meta.after ?? {}) }, (k) => this.fieldLabel(k), (v) => this.pretty(v))
            : [];
        posts.push({
          id: `au-${a.id}`, type: a.entity, occurredAt: a.createdAt,
          actor: a.user?.name,
          actorPhoto: a.user?.photoUrl ?? null,
          // "Updated an office visit", not "edited Office visit"
          title: auditTitle(a.action, a.entity),
          customerName: name ?? '',
          description: [
            ov ? [officeVisitPurposeLabel(ov.purpose), shortDay(ov.visitAt)].filter(Boolean).join(' · ') : '',
            // "Changed status, note" says again what the facts below spell out
            (auFacts.length ? '' : changedLine) || meta.action || '',
          ].filter(Boolean).join(' — '),
          status: meta.status,
          from: from({ kind: 'audit', entity: a.entity }, { actor: a.user?.name, dataSource: lead?.dataSource }),
          facts: auFacts,
          // an edit of an office visit shows the visit's photos, as the visit's own card does
          ...(ov ? (() => { const photos = officeVisitPhotoKeys(ov.id, ov.photos); return photos.length ? { photos, photoCount: photos.length } : {}; })() : {}),
          ...(a.action === 'update' && a.entityId
            ? { foldKey: `${a.entity}|${a.userId ?? ''}|${a.entityId}|${bangkokDay(a.createdAt)}`, changeKey: changes.join(','), line: changedLine || undefined, foldNoun: noun }
            : {}),
        });
      }
    }

    // Site-visit check-ins (เข้าเยี่ยม agency หน้างาน) — sale ที่เช็คอินจริง
    if (!type || ['visit', 'activity'].includes(type)) {
      const checkins = await this.prisma.visitCheckin.findMany({
        where: { ...byEmp('employeeId'), ...(fs ? { AND: [fs.ci] } : {}) },
        orderBy: { checkinAt: 'desc' }, take: 60,
        include: {
          employee: { select: { name: true, userId: true, user: { select: { photoUrl: true } } } },
          visitPlan: { include: { agency: { select: { name: true } }, employee: { select: { userId: true } } } },
          photos: { select: { url: true }, orderBy: { takenAt: 'asc' } },
        },
      }).catch(() => [] as any[]);
      for (const c of checkins as any[]) {
        const photos = photoUrls(c.photos);
        const dist = typeof c.distanceMeters === 'number' ? `${Math.round(c.distanceMeters)} m from the agency` : null;
        posts.push({
          id: `ci-${c.id}`, type: 'visit', kind: 'checkin', kindLabel: 'Check-in', occurredAt: c.checkinAt, channel: 'meet',
          actor: c.employee?.name,
          actorPhoto: c.employee?.user?.photoUrl ?? null,
          title: `Checked in for a ${feedKindOf(c.visitPlan).noun}`,
          customerName: c.visitPlan?.agency?.name ?? '',
          description: [dist, checkinGpsLabel(c.gpsStatus)].filter(Boolean).join(' · '),
          status: 'done',
          photos,
          photoCount: photos.length,
          from: from({ kind: 'checkin' }),
          facts: factsOf([
            ['Met with', [c.contactName, c.contactPosition].filter(Boolean).join(' · ')],
            ['Duration', c.durationMinutes == null ? null : `${c.durationMinutes} min`],
          ]),
          ...(c.visitPlan ? { assign: planAssign(c.visitPlan, c.visitPlan.employee?.userId) } : {}),
          // the visit's check-in is a piece of its card: its photos are the plan's (feed-describe.rules.ts)
          ...(c.visitPlanId ? {
            foldKey: activityKey(c.employee?.userId, c.visitPlanId, c.checkinAt), part: 'checkin',
            line: [`Checked in for a ${feedKindOf(c.visitPlan).noun}`, dist, checkinGpsLabel(c.gpsStatus)].filter(Boolean).join(' — '),
            media: [{ kind: 'plan', id: c.visitPlanId }] satisfies MediaRef[],
          } : {}),
        });
      }
    }

    // Announcements / company news — ประกาศที่เผยแพร่แล้วและส่งถึง user คนนี้
    if (!type || ['announcement', 'news'].includes(type)) {
      const anns = await this.prisma.announcement.findMany({
        where: { status: 'published', ...byUser('authorId') },
        orderBy: [{ isPinned: 'desc' }, { publishedAt: 'desc' }], take: 40,
      }).catch(() => [] as any[]);
      const ctx = await this.announcementCtx(userId);
      const visible = (anns as any[]).filter((a) => {
        if (a.expiredAt && new Date(a.expiredAt).getTime() <= Date.now()) return false;
        return this.announcementMatches(a, ctx);
      });
      const authorIds = [...new Set(visible.map((a) => a.authorId).filter(Boolean))];
      const authors = authorIds.length
        ? await this.prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true, photoUrl: true } }).catch(() => [])
        : [];
      const authorName = new Map(authors.map((u) => [u.id, u.name]));
      const authorPhoto = new Map(authors.map((u) => [u.id, u.photoUrl]));
      for (const a of visible) {
        posts.push({
          id: `ann-${a.id}`, type: 'announcement',
          occurredAt: a.publishedAt ?? a.createdAt,
          actor: authorName.get(a.authorId) ?? '',
          actorPhoto: authorPhoto.get(a.authorId) ?? null,
          title: `${a.isPinned ? '📌 ' : '📢 '}${a.title}`,
          customerName: '',
          description: a.summary ?? (a.content ? String(a.content).replace(/<[^>]*>/g, '').slice(0, 160) : ''),
          status: a.priority,
          link: `/news?id=${a.id}`,
          isPinned: a.isPinned,
          from: from({ kind: 'announcement' }),
        });
      }
    }

    const inRange = (fromTs == null && toTsExcl == null)
      ? posts
      : posts.filter((p) => {
          const ts = new Date(p.occurredAt).getTime();
          if (Number.isNaN(ts)) return false;
          if (fromTs != null && ts < fromTs) return false;
          // Half-open: `>= next midnight` is out, so the last day keeps every hour of itself.
          if (toTsExcl != null && ts >= toTsExcl) return false;
          return true;
        });
    inRange.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());
    void emp; // the sight above is the scope; `person` narrows it to one person's work
    // "Call" and "Text" are kinds, not sources: the plan rows above were fetched for both.
    const kinded = type === 'call' || type === 'text' ? inRange.filter((p) => p.kind === type) : inRange;
    // Fold BEFORE the limit, so 40 cards means 40 things that happened, not 40 checklist ticks.
    const folded = foldFeed(kinded, (head: any, n) => `${n} updates to the ${head.foldNoun ?? 'record'}`);
    const shown = folded.slice(0, limit);
    // Who handed out each task and activity shown, in at most three reads (feed-assigned.rules.ts).
    const assigned = await this.assignedFor(shown.map((p: any) => p.assign).filter(Boolean));
    // The photos and files of the records the cards shown are about, read once for the page.
    const mediaOf = await this.mediaFor(shown.flatMap((p: any) => (Array.isArray(p.media) ? p.media : [])));
    return shown.map((p: any) => {
      // folding bookkeeping, not something the page shows
      const out = { ...p };
      for (const k of ['foldKey', 'changeKey', 'foldNoun', 'line', 'assign', 'part', 'brief', 'media']) delete out[k];
      if (out.count === undefined) delete out.count;
      if (Array.isArray(p.media) && p.media.length) {
        const got = mediaOf(p.media);
        const photos = mergePhotoKeys(p.photos, got.photos);
        if (photos.length) { out.photos = photos; out.photoCount = photos.length; }
        if (got.files.length) out.files = got.files;
      }
      if (p.assign) out.assignedBy = assigned(p.assign);
      // a folded card lists its changes; the facts of the newest one alone would read as all of them
      if ((p.count ?? 1) > 1 && Array.isArray(p.details) && p.details.length) delete out.facts;
      if (Array.isArray(out.facts) && !out.facts.length) delete out.facts;
      return out;
    });
  }

  /**
   * The photos and files of the records the cards name (feed-media.rules.ts): the plans' from their five
   * places (visit-photos.read.ts, the Visits page's own reads), the tasks' files, and the office visits
   * a follow-up task came from. A read that fails leaves its cards without them, never the feed
   * without its cards.
   */
  private async mediaFor(refs: MediaRef[]): Promise<(refs: MediaRef[]) => { photos: string[]; files: FeedFile[] }> {
    const none = { photos: [] as string[], files: [] as FeedFile[] };
    const all = uniqueRefs(refs);
    if (!all.length) return () => none;
    const ids = (kind: MediaRef['kind']) => all.filter((r) => r.kind === kind).map((r) => r.id);
    const planIds = ids('plan');
    const taskIds = ids('task');
    const visitIds = ids('office_visit');
    const safe = async <T>(q: () => Promise<T[]>): Promise<T[]> => { try { return await q(); } catch { return []; } };
    const [plans, taskFiles, visits] = await Promise.all([
      planIds.length ? safe(() => this.prisma.visitPlan.findMany({
        where: { id: { in: planIds } }, select: { id: true, agencyId: true, employeeId: true, planDate: true, actionType: true },
      })) : [],
      taskIds.length ? safe(() => this.prisma.attachment.findMany({
        where: { entity: 'task', entityId: { in: taskIds } },
        select: { id: true, entityId: true, name: true, contentType: true }, orderBy: { createdAt: 'asc' },
      })) : [],
      visitIds.length ? safe(() => this.prisma.officeVisit.findMany({ where: { id: { in: visitIds }, deletedAt: null }, select: { id: true, photos: true } })) : [],
    ]);
    const rows = await readPlanPhotoRows(this.prisma, plans as PlanForPhotos[]);
    const planPhotos = photosOfPlans(plans as PlanForPhotos[], rows);
    const visitPhotos = new Map((visits as { id: string; photos: unknown }[]).map((v) => [v.id, officeVisitPhotoKeys(v.id, v.photos)]));
    const one = (r: MediaRef): { photos: string[]; files: FeedFile[] } => {
      if (r.kind === 'plan') {
        return { photos: (planPhotos.get(r.id) ?? []).map(planPhotoKey).filter((k): k is string => !!k), files: planFiles(r.id, rows) };
      }
      if (r.kind === 'task') return taskMedia(r.id, taskFiles as { id: string; entityId: string; name: string; contentType: string | null }[]);
      return { photos: visitPhotos.get(r.id) ?? [], files: [] };
    };
    return (refsOfCard) => {
      const parts = uniqueRefs(refsOfCard).map(one);
      return { photos: mergePhotoKeys(...parts.map((x) => x.photos)), files: mergeFiles(...parts.map((x) => x.files)) };
    };
  }

  /**
   * Who assigned the work, for many cards at once: the History "create" rows of the plans that name
   * no maker, then the makers as users and as employees (a task keeps either id). Any of these reads
   * failing leaves the cards without the line, never the feed without its cards.
   */
  private async assignedFor(sources: AssignSource[]): Promise<(s: AssignSource) => AssignedBy | null> {
    const history = new Map<string, string>();
    const who = new Map<string, Face>();
    if (!sources.length) return () => null;
    try {
      const planIds = plansNeedingHistory(sources);
      if (planIds.length) {
        const rows = await this.prisma.auditLog.findMany({
          where: { entity: 'visit_plan', action: 'create', entityId: { in: planIds }, userId: { not: null } },
          select: { entityId: true, userId: true },
          orderBy: { createdAt: 'asc' },
        });
        for (const r of rows) if (r.entityId && r.userId && !history.has(r.entityId)) history.set(r.entityId, r.userId);
      }
      const ids = assignPeopleIds(sources, history);
      if (ids.length) {
        const [users, employees] = await Promise.all([
          this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, photoUrl: true } }),
          this.prisma.employee.findMany({
            where: { id: { in: ids } },
            select: { id: true, name: true, photoUrl: true, user: { select: { photoUrl: true } } },
          }),
        ]);
        for (const u of users) who.set(u.id, { name: u.name, photoUrl: u.photoUrl ?? null });
        for (const e of employees) who.set(e.id, { name: e.name, photoUrl: e.photoUrl || e.user?.photoUrl || null });
      }
    } catch {
      return () => null;
    }
    return (s) => assignedByOf(s, history, who);
  }

  /**
   * The online leads' Zoho, respond.io, Facebook, WhatsApp and Instagram activity, from the tables the
   * syncs and the inbox already fill: one statement, then the Lead Ads forms of the new leads shown.
   * Only the leads in the viewer's sight; respond.io for a manager only, and not while it is hidden.
   */
  private async onlineFeed(
    viewer: FeedViewer,
    q: { source?: string; limit: number; range: { gte?: Date; lt?: Date } | null | undefined; who: { employeeId: string; userId: string } | null },
  ) {
    const sources = onlineSourcesFor(q.source, { respondIo: workVisibility(viewer) === 'company' && !respondIoHidden() });
    if (!sources) throw new BadRequestException('Choose Zoho, Facebook, Instagram, WhatsApp or respond.io');
    const ids = await sightIds(this.prisma, await this.sight.sightFor(viewer));
    const to = q.range?.lt ?? new Date();
    const from = q.range?.gte ?? new Date(to.getTime() - ONLINE_DEFAULT_DAYS * DAY);
    const asked = onlineFeedSql({ from, to, leadIds: ids.all ? null : ids.leadIds, person: q.who, sources, take: q.limit });
    if (!asked) return [];
    const rows = await this.prisma.$queryRawUnsafe<OnlineRow[]>(asked.sql, ...asked.params);
    const fromForms = [...new Set(rows.filter((r) => r.src === 'arrived' && r.a === 'meta_lead_ads').map((r) => r.lead_id))];
    const forms = new Map<string, LeadForm>();
    if (fromForms.length) {
      const events = await this.prisma.metaLeadEvent.findMany({
        where: { customerLeadId: { in: fromForms } },
        select: { customerLeadId: true, formName: true, campaignName: true },
        orderBy: { createdAt: 'asc' },
      });
      // the first form a customer filled is the one that brought them
      for (const e of events) if (e.customerLeadId && !forms.has(e.customerLeadId)) forms.set(e.customerLeadId, { formName: e.formName, campaignName: e.campaignName });
    }
    return rows.map((r) => onlineCard(r, forms.get(r.lead_id)));
  }

  /** The same answer for one item, for its detail dialog. */
  private async assignedOne(s: AssignSource): Promise<AssignedBy | null> {
    return (await this.assignedFor([s]))(s);
  }

  /** Summary stat cards. */
  async summary(userId: string) {
    const emp = await this.resolveEmployee(userId);
    const [visit, newLeads, wonDeals, completedOrder, totalCase, sentQuotation] = await Promise.all([
      emp ? this.prisma.visitPlan.count({ where: { employeeId: emp.id, ...physicalVisitWhere() } }) : 0,
      this.prisma.customerLead.count({ where: { primaryType: 'lead' } }),
      this.prisma.customerRecord.count({ where: { kind: 'deal', status: 'Won' } }),
      this.prisma.customerRecord.count({ where: { kind: 'sales_order', status: 'Created' } }),
      this.prisma.customerRecord.count({ where: { kind: 'case' } }),
      this.prisma.customerRecord.count({ where: { kind: 'quotation', status: 'Created' } }),
    ]);
    return { visit, newLeads, wonDeals, completedOrder, totalCase, sentQuotation };
  }

  /** Overdue tasks for the current user. */
  async overdue(userId: string) {
    const emp = await this.resolveEmployee(userId);
    if (!emp) return [];
    const today = businessDay().dateKey; // `dueDate` is a @db.Date; server midnight is UTC (2026-11-28)
    // the one definition of overdue (task-overdue.rules.ts): the roll-over moves a late task's due
    // date onto today, so `dueDate < today` alone missed every one; `not: 'done'` also counted
    // cancelled tasks (owner, 2026-12-01)
    const tasks = await this.prisma.task.findMany({
      // every task the person is on, not only those they lead (task-people.rules.ts)
      where: { AND: [onTaskWhere(emp.id), overdueTaskWhere(today)] },
      orderBy: [{ carryCount: 'desc' }, { dueDate: 'asc' }], take: 20,
      include: { agency: { select: { name: true } } },
    });
    return tasks.map((t) => ({ id: t.id, title: t.title, customerName: t.agency?.name ?? t.customerName ?? '', dueDate: t.dueDate }));
  }

  /** Leaderboard by metric across sales/closers. */
  async leaderboard(metric: string, userId: string) {
    const employees = await this.prisma.employee.findMany({
      where: { isActive: true, position: { in: [...SELLING_POSITIONS] as never } },
      select: { id: true, name: true, code: true, userId: true, user: { select: { photoUrl: true } } },
    });
    const monthAgo = new Date(Date.now() - 30 * DAY);
    const rows = await Promise.all(employees.map(async (e) => {
      let score = 0;
      if (metric === 'conversation') score = await this.prisma.task.count({ where: { assignedToId: e.id, tag: 'call', status: 'done', doneAt: { gte: monthAgo } } });
      else if (metric === 'won') score = await this.prisma.visitPlan.count({ where: { employeeId: e.id, status: 'done', report: { visitType: 'agency_brings_client' } } });
      else if (metric === 'closed') { const done = await this.prisma.visitPlan.count({ where: { employeeId: e.id, status: 'done' } }); const total = await this.prisma.visitPlan.count({ where: { employeeId: e.id } }); score = total ? Math.round((done / total) * 100) : 0; }
      else score = await this.prisma.visitPlan.count({ where: { employeeId: e.id, status: 'done', planDate: { gte: monthAgo } } }); // activity
      return { id: e.id, name: e.name, code: e.code, photoUrl: (e as any).user?.photoUrl ?? null, score, isMe: e.userId === userId };
    }));
    rows.sort((a, b) => b.score - a.score);
    return rows.map((r, i) => ({ ...r, rank: i + 1 }));
  }

  /** Team dashboard — per-staff Lead/Prospect/Customer + ongoing activity/task/deal/chat/quotation/salesorder + overdue summary. */
  /**
   * Per-team metrics for the Teams page (AC-08).
   *
   * Everything is attributed through the team's MEMBERS, because that is the only link a team has
   * to any of this - `Team.members` is the relation, and agencies, visits, tasks and deals all hang
   * off an employee, not off a team.
   *
   * `unitsSold` uses the same definition as everywhere else - won stages only, rentals excluded -
   * and says so, through the same rules module FR16 reads. Two definitions of "units sold" is how
   * this page and the agency page end up disagreeing, which is exactly what AC-08's acceptance
   * measures: "displayed totals match the underlying records for the same filters/date range".
   *
   * The range is half-open: `gte: from` and `lt: endOfDayExclusive(to)`. A `lte: midnight` against
   * a timestamp column drops the last day of the range, and this project has already been bitten by
   * that - see common/day-range.ts.
   */
  async teamsOverview(user: RequestUser, params: { from?: string; to?: string } = {}) {
    if (!canViewTeamsOverview(user?.role)) {
      throw new ForbiddenException('Only an Admin can view the Teams overview');
    }
    const from = parseDayUTC(params.from);
    const toExclusive = endOfDayExclusive(params.to);
    // Bangkok days (owner, 2026-11-19): `planDate` and `apptDate` are `@db.Date` and take the keys;
    // `createdAt` is a timestamp and takes the instants.
    const within = (field: string, at: 'key' | 'instant' = 'key') => {
      if (!(from || toExclusive)) return {}; // no range = no date filter, not an empty one
      const keys = { ...(from ? { gte: from } : {}), ...(toExclusive ? { lt: toExclusive } : {}) };
      return { [field]: at === 'instant' ? businessInstants(keys) : keys };
    };

    const [teams, members, wonStages] = await Promise.all([
      this.prisma.team.findMany({
        where: { isActive: true },
        select: { id: true, code: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.employee.findMany({
        where: { isActive: true },
        select: { id: true, userId: true, teamId: true },
      }),
      this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } })
        .then((r) => r.map((x) => x.key))
        .catch(() => [] as string[]),
    ]);

    const empIds = members.map((m) => m.id);
    const userIds = members.map((m) => m.userId).filter(Boolean) as string[];
    if (!empIds.length) {
      const rows = rollUpTeams(teams, members, {});
      return { rows, totals: totalsOf(rows), soldUnitsDefinition: SOLD_UNITS_DEFINITION, period: describePeriod(params.from, params.to) };
    }

    const [assignments, visits, appts, tasksPending, tasksDone, deals] = await Promise.all([
      this.prisma.agencyAssignment.findMany({
        where: { employeeId: { in: empIds }, isActive: true },
        select: { employeeId: true, agencyId: true },
      }),
      this.prisma.visitPlan.groupBy({
        by: ['employeeId'],
        // visits we made, keyed as a visit (2026-12-27, the Seller Report's rule)
        where: { employeeId: { in: empIds }, ...within('planDate'), ...physicalVisitWhere() },
        _count: { _all: true },
      }),
      this.prisma.appointment.groupBy({
        by: ['saleId'],
        where: { saleId: { in: userIds }, deletedAt: null, ...within('apptDate') },
        _count: { _all: true },
      }),
      this.prisma.task.groupBy({
        by: ['assignedToId'],
        where: { assignedToId: { in: empIds }, status: { not: 'done' }, ...within('createdAt', 'instant') },
        _count: { _all: true },
      }),
      this.prisma.task.groupBy({
        by: ['assignedToId'],
        where: { assignedToId: { in: empIds }, status: 'done', ...within('createdAt', 'instant') },
        _count: { _all: true },
      }),
      // Deals are attributed by the agency's assigned seller, because a booking carries an agency,
      // not an employee. One query, grouped in memory, rather than one per team.
      this.prisma.booking.findMany({
        where: { deletedAt: null, agencyId: { not: null }, ...within('createdAt', 'instant') },
        select: { agencyId: true, status: true, unitCount: true, dealType: true },
      }),
    ]);

    // Each agency's main seller, from ALL its sellers - the main seller may be outside these teams.
    const mainByAgency = mainSellerByAgency(await readSellerRows(this.prisma, [...new Set(assignments.map((a) => a.agencyId))]));
    const agenciesByEmployee = new Map<string, Set<string>>();
    const employeesByAgency = new Map<string, string[]>();
    for (const a of assignments) {
      if (!agenciesByEmployee.has(a.employeeId)) agenciesByEmployee.set(a.employeeId, new Set());
      agenciesByEmployee.get(a.employeeId)!.add(a.agencyId);
      const list = employeesByAgency.get(a.agencyId) ?? [];
      list.push(a.employeeId);
      employeesByAgency.set(a.agencyId, list);
    }

    const unitsSoldByEmployee = new Map<string, number>();
    const unitsHoldingByEmployee = new Map<string, number>();
    for (const d of deals) {
      if (!d.agencyId) continue;
      // A2 - a rental is not a sold unit. Same rule as everywhere else.
      if (d.dealType === 'rental') continue;
      const owners = employeesByAgency.get(d.agencyId) ?? [];
      if (!owners.length) continue;
      const units = d.unitCount ?? 1;
      const target = wonStages.includes(d.status)
        ? unitsSoldByEmployee
        : d.status === 'holding_reservation' ? unitsHoldingByEmployee : null;
      if (!target) continue;
      /**
       * An agency with two assigned sellers would otherwise count its units twice. The deal is
       * credited to ONE of them - its MAIN seller (owner, 2026-12-22: the main seller gets the sales
       * credit; it used to be whichever row came first) - so the team total equals the real number
       * of units. Attributing it to both would double a figure people compare against Mango.
       */
      const owner = mainByAgency.get(d.agencyId) ?? owners[0];
      target.set(owner, (target.get(owner) ?? 0) + units);
    }

    const num = (rows: { _count: { _all: number } }[], key: string) =>
      new Map(rows.map((r) => [String((r as unknown as Record<string, unknown>)[key] ?? ''), r._count._all]));

    const rows = rollUpTeams(teams, members, {
      agenciesByEmployee,
      agencyVisitsByEmployee: num(visits, 'employeeId'),
      officeVisitsByUser: num(appts, 'saleId'),
      tasksPendingByEmployee: num(tasksPending, 'assignedToId'),
      tasksCompletedByEmployee: num(tasksDone, 'assignedToId'),
      unitsSoldByEmployee,
      unitsHoldingByEmployee,
      planByEmployee: await this.teamPlanTargets(empIds, params),
    });

    return {
      rows,
      totals: totalsOf(rows),
      soldUnitsDefinition: SOLD_UNITS_DEFINITION,
      period: describePeriod(params.from, params.to),
    };
  }

  /** Monthly plan targets for the months the range touches. No range = the current month. */
  private async teamPlanTargets(empIds: string[], params: { from?: string; to?: string }) {
    const start = params.from ? new Date(params.from) : new Date();
    const end = params.to ? new Date(params.to) : start;
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return new Map();
    const plans = await this.prisma.monthlyPlan.findMany({
      where: {
        employeeId: { in: empIds },
        OR: [{
          year: { gte: start.getUTCFullYear(), lte: end.getUTCFullYear() },
        }],
      },
      select: { employeeId: true, year: true, month: true, visitTarget: true, workDayTarget: true, newAgencyTarget: true },
    }).catch(() => [] as { employeeId: string; year: number; month: number; visitTarget: number; workDayTarget: number; newAgencyTarget: number }[]);

    const inRange = (y: number, m: number) => {
      const d = Date.UTC(y, m - 1, 1);
      return d >= Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)
        && d <= Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1);
    };
    const out = new Map<string, { visitTarget: number; workDayTarget: number; newAgencyTarget: number }>();
    for (const pl of plans) {
      if (!inRange(pl.year, pl.month)) continue;
      const cur = out.get(pl.employeeId) ?? { visitTarget: 0, workDayTarget: 0, newAgencyTarget: 0 };
      cur.visitTarget += pl.visitTarget;
      cur.workDayTarget += pl.workDayTarget;
      cur.newAgencyTarget += pl.newAgencyTarget;
      out.set(pl.employeeId, cur);
    }
    return out;
  }

  async team(user: RequestUser, params: { teamId?: string; role?: string }) {
    /**
     * AC-08 - this had NO role requirement at all, so any signed-in account could read every
     * employee's lead, task, activity and deal counts by calling it directly. The page gated itself
     * in the browser only, which the change request says is not enough.
     */
    if (!canViewTeamsOverview(user?.role)) {
      throw new ForbiddenException('Only an Admin can view the Teams page');
    }
    // Today in Bangkok (owner, 2026-11-19): the key for `dueDate`/`planDate` (@db.Date), and the
    // instant it began for `nextFollowUpAt` (a timestamp).
    const today = businessDay().dateKey;
    const todayStart = businessDayStart(today);
    const employees = await this.prisma.employee.findMany({
      where: { isActive: true, ...(params.teamId ? { teamId: params.teamId } : {}) },
      select: { id: true, name: true, code: true, position: true, userId: true, user: { select: { photoUrl: true } } },
      orderBy: { name: 'asc' },
    });
    const empByUser = new Map(employees.filter((e) => e.userId).map((e) => [e.userId as string, e.id]));

    const [leads, tasks, overdueTasks, plans, overduePlans, records, openStages] = await Promise.all([
      this.prisma.customerLead.findMany({ select: { ownerIds: true, primaryType: true } }),
      this.prisma.task.groupBy({ by: ['assignedToId'], where: { status: { notIn: OPEN_TASK_EXCLUDED } }, _count: { _all: true } }),
      /**
       * A CANCELLED task is not overdue — somebody decided it would not be done, which is the
       * opposite of it being late. `not: 'done'` counted them, and 21 of the 593 this answered
       * on 20 October were cancelled.
       */
      // ...and the one definition of overdue (task-overdue.rules.ts, owner 2026-12-01), which also
      // leaves done and cancelled out
      this.prisma.task.groupBy({
        by: ['assignedToId'],
        where: overdueTaskWhere(today),
        _count: { _all: true },
      }),
      this.prisma.visitPlan.groupBy({ by: ['employeeId'], where: { status: 'pending' }, _count: { _all: true } }),
      /**
       * Overdue activity: a visit still marked pending on a day that has passed. The tile for this
       * had been reading 0 since it was written — `overdueActivity` was initialised and never
       * added to — while production held 830 of them.
       */
      this.prisma.visitPlan.groupBy({
        by: ['employeeId'],
        where: { status: 'pending', planDate: { lt: today } },
        _count: { _all: true },
      }),
      this.prisma.customerRecord.findMany({ select: { kind: true, createdById: true, status: true } }),
      // a deal is open while its stage is neither won nor lost - the same test createDeal uses
      this.prisma.dealStage.findMany({ where: { isWon: false, isLost: false }, select: { key: true } }),
    ]);

    const init = () => ({ lead: 0, prospect: 0, customer: 0, activity: 0, task: 0, deal: 0, chat: 0, quotation: 0, salesOrder: 0, overdueTask: 0, overdueActivity: 0, overdueDeal: 0 });
    const map = new Map(employees.map((e) => [e.id, init()]));
    for (const l of leads) for (const oid of l.ownerIds) { const m = map.get(oid); if (m) { if (l.primaryType === 'lead') m.lead++; else if (l.primaryType === 'prospect') m.prospect++; else if (l.primaryType === 'customer') m.customer++; } }
    for (const t of tasks) { const m = map.get(t.assignedToId); if (m) m.task += t._count._all; }
    for (const t of overdueTasks) { const m = map.get(t.assignedToId); if (m) m.overdueTask += t._count._all; }
    for (const p of plans) { const m = map.get(p.employeeId); if (m) m.activity += p._count._all; }
    for (const p of overduePlans) { const m = map.get(p.employeeId); if (m) m.overdueActivity += p._count._all; }

    const overdueDeals = openStages.length
      ? await this.prisma.booking.groupBy({
        by: ['saleId'],
        where: {
          deletedAt: null,
          status: { in: openStages.map((s) => s.key) },
          nextFollowUpAt: { lt: todayStart },
        },
        _count: { _all: true },
      })
      : [];
    // a Booking names its seller by USER id; this page is keyed by employee
    for (const d of overdueDeals) {
      const eid = d.saleId ? empByUser.get(d.saleId) : undefined;
      const m = eid ? map.get(eid) : undefined;
      if (m) m.overdueDeal += d._count._all;
    }
    for (const r of records) { const eid = r.createdById ? empByUser.get(r.createdById) : undefined; const m = eid ? map.get(eid) : undefined; if (!m) continue; if (r.kind === 'deal') m.deal++; else if (r.kind === 'conversation') m.chat++; else if (r.kind === 'quotation') m.quotation++; else if (r.kind === 'sales_order') m.salesOrder++; }

    let rows = employees.map((e) => ({ id: e.id, name: e.name, code: e.code, position: e.position, photoUrl: e.user?.photoUrl ?? null, ...map.get(e.id)! }));
    if (params.role) rows = rows.filter((r) => (r.position ?? '').toLowerCase().includes(params.role!.toLowerCase()));

    const summary = {
      prospectPendingDeal: rows.reduce((s, r) => s + r.prospect, 0),
      overdueActivity: rows.reduce((s, r) => s + r.overdueActivity, 0),
      overdueTask: rows.reduce((s, r) => s + r.overdueTask, 0),
      /**
       * An open deal whose FOLLOW-UP date has passed (owner, 20 October).
       *
       * The question was which date makes a deal overdue. The answer given was "the expected
       * close date" — and the deals board has no such field: a Booking carries `nextFollowUpAt`
       * and `expireDate` and nothing else. The only `expectedCloseDate` in the database belongs
       * to the 1,252 deals imported from Venio, 1,250 of which are already past it, and to
       * `CustomerRecord`, which holds exactly one deal in the whole system.
       *
       * So the owner chose the follow-up date as the stand-in, and the tile says which date it
       * counted — a figure people act on has to carry its basis, the way the sold-units tiles do.
       */
      overdueDeal: rows.reduce((s, r) => s + r.overdueDeal, 0),
      overdueDealBasis: 'follow-up date',
    };
    return { summary, rows };
  }

  /** Pending replies — unread notifications standing in for unanswered inbound. */
  async pendingReplies(userId: string) {
    const n = await this.prisma.inAppNotification.findMany({
      where: { userId, read: false }, orderBy: { createdAt: 'desc' }, take: 10,
    });
    // `link` so the widget opens what the notification is about (owner, 2026-12-05)
    return n.map((x) => ({ id: x.id, title: x.title, body: x.body, createdAt: x.createdAt, link: x.link ?? null, type: x.type }));
  }

  // ── รายละเอียดของรายการใน Activity Feed ────────────────────────────────
  /**
   * ทำค่าให้อ่านออก — ค่าว่าง/วันที่/บูลีน ไม่ควรโชว์ดิบ ๆ
   *
   * Objects and arrays used to end in `JSON.stringify`, which is what put
   * `{"brochure":false,"contract":true,...}` on screen for a checklist change. See
   * `pretty-value.ts` for why the formatting lives in its own module and takes no label registry.
   */
  private pretty(v: unknown): string {
    return prettyValue(v);
  }

  /** แยกชื่อฟิลด์ให้อ่านง่าย: nextActionType → Next action type */
  private fieldLabel(f: string): string {
    return labelFromKey(f);
  }

  /**
   * The person the feed is narrowed to, as both ids: sources keep a person as a User id (bookings,
   * office visits, audit, announcements, customer records) or an Employee id (tasks, visit plans,
   * check-ins). `person` is the Employee id the staff picker sends; a User id is accepted too.
   * Someone with no login still has Employee-keyed work, so a missing userId matches nothing on
   * the User-keyed sources rather than everything.
   */
  private async feedPerson(person?: string): Promise<{ employeeId: string; userId: string } | null> {
    if (!person || person === 'all') return null;
    const e = await this.prisma.employee.findFirst({
      where: { OR: [{ id: person }, { userId: person }] }, select: { id: true, userId: true },
    });
    if (!e) throw new BadRequestException('That person is not on the staff list');
    return { employeeId: e.id, userId: e.userId ?? '__no_login__' };
  }

  /**
   * คลิกรายการใน feed แล้วดูรายละเอียด
   * จุดสำคัญคือ audit log — feed บอกแค่ "Changed: outcome" แต่ของจริงมี before/after อยู่
   */
  async feedDetail(feedId: string, viewer: FeedViewer) {
    const [prefix, ...rest] = String(feedId).split('-');
    const id = rest.join('-');
    if (!id) throw new NotFoundException('Item not found');
    // only what the viewer's feed could list opens (owner, 2026-12-10)
    await this.assertFeedItem(prefix, id, viewer);
    const viewerId = viewer.id;
    // the page it came in on, as the card says it (feed-facts.rules.ts)
    const respondIo = !respondIoHidden();
    const from = (src: Parameters<typeof feedFrom>[0], who: Parameters<typeof feedFrom>[1] = {}) => feedFrom(src, { ...who, respondIo });

    if (prefix === 'au') {
      const a = await this.prisma.auditLog.findUnique({
        where: { id },
        include: { user: { select: { name: true, email: true, photoUrl: true } } },
      });
      if (!a) throw new NotFoundException('Item not found');
      const meta: any = a.metadata ?? {};
      const before: any = meta.before ?? {};
      const after: any = meta.after ?? {};
      const fields: string[] = Array.isArray(meta.changes) && meta.changes.length
        ? meta.changes
        : [...new Set([...Object.keys(before), ...Object.keys(after)])];

      // ผู้เขียน audit บางที่เก็บค่าใหม่ไว้ระดับบนสุด (meta.outcome) ไม่ได้อยู่ใน meta.after
      // A field changed with no value kept is named, not printed as "— → —" (feed-detail.rules.ts).
      // An office visit edit always opens as the owner chose (2026-12-27): the fields it updated,
      // then the visit itself.
      const isVisit = a.entity === 'office_visit';
      const { changes, named } = isVisit
        ? { changes: [], named: namedFields(fields, (f) => VISIT_FIELD_LABEL[f] || this.fieldLabel(f)) }
        : splitAuditChanges(fields, before, after, meta, (f) => this.fieldLabel(f), (_f, v) => this.pretty(v));

      // ข้อมูลอื่นที่ผู้เขียน audit แนบมา เช่น reason / nextActionAt / note
      const SKIP = new Set(['before', 'after', 'changes', 'remark', 'action', 'agencyName', 'customerName', ...fields]);
      const extras: Record<string, string> = {};
      for (const [k, v] of Object.entries(meta)) {
        // an office visit's details are the visit's own; "Note: photo added" is not its note
        if (isVisit) break;
        if (SKIP.has(k) || v === null || v === undefined || v === '') continue;
        if (typeof v === 'object') continue;
        extras[this.fieldLabel(k)] = this.pretty(v);
      }

      // บริบทของสิ่งที่ถูกแก้ — ให้รู้ว่าแก้ของ agency ไหน วันไหน
      let context: Record<string, string> = {};
      let link: string | null = null;
      let leadSource: string | null = null;
      let photos: string[] | undefined;
      if (isVisit && a.entityId) {
        // the visit itself, as its own card opens it: an edit row keeps only what changed
        const o = await this.prisma.officeVisit.findUnique({ where: { id: a.entityId }, select: OV_DETAIL_SELECT }).catch(() => null);
        if (o) {
          const [ovAgency, ovSale] = await Promise.all([
            o.agencyId ? this.prisma.agency.findUnique({ where: { id: o.agencyId }, select: { name: true, code: true } }).catch(() => null) : null,
            o.saleId ? this.prisma.user.findUnique({ where: { id: o.saleId }, select: { name: true } }).catch(() => null) : null,
          ]);
          photos = photoUrls(o.photos);
          context = officeVisitContext(o, ovAgency, ovSale?.name ?? null, photos.length);
          link = `/office-visits?open=${a.entityId}`;
        }
      } else if (a.entity === 'visit_plan' && a.entityId) {
        const vp = await this.prisma.visitPlan.findUnique({
          where: { id: a.entityId },
          select: { planDate: true, status: true, actionType: true, note: true,
            agency: { select: { name: true, code: true } }, employee: { select: { name: true } } },
        }).catch(() => null);
        if (vp) {
          context = {
            Agency: vp.agency?.name ?? '—',
            'Agency code': vp.agency?.code ?? '—',
            Owner: vp.employee?.name ?? '—',
            'Plan date': vp.planDate ? vp.planDate.toISOString().slice(0, 10) : '—',
            Status: vp.status ?? '—',
            Type: vp.actionType ?? '—',
            ...(vp.note ? { Note: vp.note } : {}),
          };
          // The plan itself, not the list it lives in (owner, 2026-11-10: "เมื่อคลิก open แล้ว
          // ให้ไปรายการนั้นเลย ไม่เข้าไปที่หน้ารวม"). `/plans` is worse than it looks: it opens
          // on its own range of today MINUS TWO DAYS, so a plan from last week was not merely
          // unhighlighted, it was not on the page at all.
          link = `/visits/${a.entityId}`;
        }
      } else if (a.entity === 'agency' && a.entityId) {
        const ag = await this.prisma.agency.findUnique({
          where: { id: a.entityId }, select: { name: true, code: true, phone: true, zone: true },
        }).catch(() => null);
        if (ag) {
          context = { Agency: ag.name, Code: ag.code, Phone: ag.phone ?? '—', Zone: ag.zone ?? '—' };
          // By id, not by name search. Two agencies can share a name, and a search lands on a
          // filtered list that still has to be read and clicked.
          link = `/agencies/${a.entityId}`;
        }
      } else if (a.entity === 'customer_lead' && a.entityId) {
        // the customer, with what they were registered with: the row itself keeps only what changed
        const l = await this.prisma.customerLead.findUnique({
          where: { id: a.entityId },
          select: { name: true, phone: true, mobile: true, email: true, interestedIn: true, qualProject: true, qualBudget: true,
            qualUnitType: true, qualPurpose: true, qualTimeline: true, source: true, onlineChannel: true, leadType: true,
            nationality: true, languageTag: true, agencyName: true, note: true, dataSource: true },
        }).catch(() => null);
        if (l) {
          context = { Customer: l.name, ...Object.fromEntries(leadFacts(l).map((f) => [f.label, f.value])), ...(l.note?.trim() ? { Note: l.note.trim() } : {}) };
          link = `/customers/${a.entityId}`;
          leadSource = l.dataSource;
        }
      } else if (meta.agencyName || meta.customerName) {
        context = { Name: meta.agencyName ?? meta.customerName };
      }
      // what the record says comes first; a note the row carried does not overwrite the visit's own Note
      for (const [k, v] of Object.entries(extras)) if (!(k in context)) context[k] = v;

      return {
        kind: 'audit',
        action: a.action,
        entity: a.entity,
        title: auditTitle(a.action, a.entity),
        from: from({ kind: 'audit', entity: a.entity }, { actor: a.user?.name, dataSource: leadSource }),
        actor: a.user?.name ?? 'System',
        actorPhoto: a.user?.photoUrl ?? null,
        occurredAt: a.createdAt,
        changes,
        // changed, with no value kept: "Fields updated: Note, Result, …"
        changedFields: named,
        context,
        link,
        ...(photos ? { photos } : {}),
        remark: meta.remark ?? meta.action ?? null,
      };
    }

    // รายการที่ไม่ใช่ audit — ชี้ไปยังตัวงานจริง
    const loaders: Record<string, () => Promise<any>> = {
      cr: async () => {
        const r = await this.prisma.customerRecord.findUnique({ where: { id } });
        if (!r) return null;
        const [lead, writer] = await Promise.all([
          this.prisma.customerLead.findUnique({ where: { id: r.customerLeadId }, select: { name: true } }),
          r.createdById ? this.prisma.user.findUnique({ where: { id: r.createdById }, select: { name: true, photoUrl: true } }) : null,
        ]);
        const d: any = r.data ?? {};
        return {
          kind: r.kind,
          title: d.subject || d.dealName || d.conversationType || d.contractName || d.eventName || customerRecordLabel(r.kind),
          from: from({ kind: 'record', recordKind: r.kind, marks: { followUpReport: d.followUpReport, imported: d.imported } }, { actor: writer?.name, text: d.description || d.note }),
          actor: writer?.name ?? 'System',
          actorPhoto: writer?.photoUrl ?? null,
          occurredAt: r.createdAt,
          link: `/customers/${r.customerLeadId}?tab=${encodeURIComponent(customerRecordTab(r.kind))}`,
          context: {
            Customer: lead?.name ?? '—',
            Type: customerRecordLabel(r.kind),
            ...(r.status ? { Status: r.status } : {}),
            ...(r.dueDate ? { Due: r.dueDate.toISOString().slice(0, 10) } : {}),
            ...customerRecordFacts(d),
          },
        };
      },
      task: async () => {
        const t = await this.prisma.task.findUnique({
          where: { id },
          select: { title: true, description: true, status: true, dueDate: true, createdAt: true, type: true, sourceType: true, ...PRIVATE_TASK_SELECT,
            agency: { select: { name: true } }, assignedTo: { select: { name: true, userId: true } } },
        });
        if (t?.privateOwnerId && !maySeeTask(await taskViewer(this.prisma, viewerId), t)) return null;
        if (!t) return null;
        const by = await this.assignedOne({ kind: 'task', type: t.type, createdById: t.createdById, assignedToId: t.assignedToId, assigneeUserId: t.assignedTo?.userId ?? null });
        return { kind: 'task', title: t.title, occurredAt: t.createdAt, link: `/management/tasks/${id}`,
          from: from({ kind: 'task', sourceType: t.sourceType, type: t.type }),
          context: { Status: t.status ?? '—', Due: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : '—',
            Agency: t.agency?.name ?? '—', 'Assigned to': t.assignedTo?.name ?? '—',
            ...assignedLine(by),
            ...(t.description ? { Details: t.description } : {}) } };
      },
      ann: async () => {
        const n = await this.prisma.announcement.findUnique({
          where: { id }, select: { title: true, summary: true, content: true, createdAt: true, priority: true },
        });
        return n && { kind: 'announcement', title: n.title, occurredAt: n.createdAt, link: `/news?id=${id}`, from: from({ kind: 'announcement' }),
          context: { Priority: n.priority ?? '—', ...((n.summary || n.content) ? { Message: (n.summary || n.content) as string } : {}) } };
      },
      ov: async () => {
        const o = await this.prisma.officeVisit.findUnique({ where: { id }, select: OV_DETAIL_SELECT });
        if (!o) return null;
        // OfficeVisit keeps ids, not relations — resolve the names the same way the feed does
        const [ovAgency, ovSale] = await Promise.all([
          o.agencyId ? this.prisma.agency.findUnique({ where: { id: o.agencyId }, select: { name: true, code: true } }).catch(() => null) : null,
          o.saleId ? this.prisma.user.findUnique({ where: { id: o.saleId }, select: { name: true, photoUrl: true } }).catch(() => null) : null,
        ]);
        const ovPhotos = photoUrls(o.photos);
        return {
          kind: 'office_visit',
          from: from({ kind: 'office_visit' }, { actor: ovSale?.name }),
          photos: ovPhotos,
          title: `Office visit · ${officeVisitPurposeLabel(o.purpose) || '—'}`,
          actor: ovSale?.name,
          actorPhoto: ovSale?.photoUrl ?? null,
          occurredAt: o.visitAt,
          link: `/office-visits?open=${id}`,
          // every report field, the same list an edit of this visit opens with (feed-detail.rules.ts)
          context: officeVisitContext(o, ovAgency, ovSale?.name ?? null, ovPhotos.length),
        };
      },
      ci: async () => {
        const c = await this.prisma.visitCheckin.findUnique({
          where: { id },
          select: { checkinAt: true, checkOutAt: true, durationMinutes: true, distanceMeters: true,
            withinRadius: true, gpsStatus: true, isMockGps: true,
            contactName: true, contactPosition: true, contactPhone: true,
            employee: { select: { name: true, user: { select: { photoUrl: true } } } },
            visitPlan: { select: { id: true, planDate: true, status: true, actionType: true,
              createdById: true, note: true, employee: { select: { userId: true } },
              agency: { select: { name: true, code: true } } } },
            photos: { select: { url: true }, orderBy: { takenAt: 'asc' } } },
        });
        if (!c) return null;
        const ciBy = c.visitPlan ? await this.assignedOne(planAssign(c.visitPlan, c.visitPlan.employee?.userId)) : null;
        return {
          kind: 'checkin',
          from: from({ kind: 'checkin' }),
          photos: photoUrls(c.photos),
          title: 'Site Visit check-in',
          actor: c.employee?.name,
          actorPhoto: c.employee?.user?.photoUrl ?? null,
          occurredAt: c.checkinAt,
          link: c.visitPlan?.id ? `/visits/${c.visitPlan.id}` : '/plans',
          context: {
            Agency: c.visitPlan?.agency?.name ?? '—',
            ...(c.visitPlan?.agency?.code ? { 'Agency code': c.visitPlan.agency.code } : {}),
            'Checked in by': c.employee?.name ?? '—',
            ...assignedLine(ciBy),
            GPS: checkinGpsLabel(c.gpsStatus, c.withinRadius),
            Distance: c.distanceMeters == null ? '—' : `${c.distanceMeters} m`,
            ...(c.isMockGps ? { Warning: 'Mock GPS was detected on this check-in' } : {}),
            ...(c.checkOutAt ? { 'Checked out': c.checkOutAt.toISOString() } : {}),
            ...(c.durationMinutes == null ? {} : { Duration: `${c.durationMinutes} min` }),
            ...(c.contactName ? { 'Met with': [c.contactName, c.contactPosition].filter(Boolean).join(' · ') } : {}),
            ...(c.contactPhone ? { 'Contact phone': c.contactPhone } : {}),
            ...(c.visitPlan?.planDate ? { 'Plan date': c.visitPlan.planDate.toISOString().slice(0, 10) } : {}),
            ...(c.visitPlan?.status ? { 'Plan status': c.visitPlan.status } : {}),
            ...(c.visitPlan?.actionType ? { Type: c.visitPlan.actionType } : {}),
          },
        };
      },
      vr: async () => {
        const r = await this.prisma.visitReport.findUnique({
          where: { id },
          select: { createdAt: true, summary: true, conversation: true, problems: true, actionPlan: true,
            recipientName: true, interestLevel: true, newLeads: true, nextVisitDate: true,
            purposes: true, visitType: true,
            visitPlan: { select: { id: true, planDate: true, status: true, workflowTemplate: true, actionType: true,
              communicationType: true, plannedCommunicationType: true, communicationPlatform: true, communicationPlatformOther: true,
              createdById: true, note: true,
              agency: { select: { name: true, code: true } },
              employee: { select: { name: true, userId: true, user: { select: { photoUrl: true } } } } } } },
        });
        if (!r) return null;
        const vrBy = r.visitPlan ? await this.assignedOne(planAssign(r.visitPlan, r.visitPlan.employee?.userId)) : null;
        const purposes = Array.isArray(r.purposes) ? r.purposes.filter(Boolean).join(' · ') : '';
        return {
          kind: 'visit_report',
          from: from({ kind: 'report' }),
          // the same words as the feed card it was opened from: "Called by phone report", "Texted via LINE report"
          title: `${reportHeadline(r.visitPlan)} report`,
          actor: r.visitPlan?.employee?.name,
          actorPhoto: r.visitPlan?.employee?.user?.photoUrl ?? null,
          occurredAt: r.createdAt,
          link: r.visitPlan?.id ? `/visits/${r.visitPlan.id}` : '/plans',
          context: {
            Agency: r.visitPlan?.agency?.name ?? '—',
            ...(r.visitPlan?.agency?.code ? { 'Agency code': r.visitPlan.agency.code } : {}),
            Reported: r.visitPlan?.employee?.name ?? '—',
            ...assignedLine(vrBy),
            ...(r.visitPlan?.planDate ? { 'Plan date': r.visitPlan.planDate.toISOString().slice(0, 10) } : {}),
            ...(r.visitType ? { Type: r.visitType } : {}),
            ...(purposes ? { Purposes: purposes } : {}),
            ...(r.recipientName ? { 'Met with': r.recipientName } : {}),
            ...(r.interestLevel ? { 'Interest level': r.interestLevel } : {}),
            ...(r.summary ? { Summary: r.summary } : {}),
            ...(r.conversation ? { Conversation: r.conversation } : {}),
            ...(r.problems ? { Problems: r.problems } : {}),
            ...(r.actionPlan ? { 'Action plan': r.actionPlan } : {}),
            ...(r.newLeads ? { 'New leads': String(r.newLeads) } : {}),
            ...(r.nextVisitDate ? { 'Next visit': r.nextVisitDate.toISOString().slice(0, 10) } : {}),
          },
        };
      },
      bk: async () => {
        const b = await this.prisma.booking.findUnique({
          where: { id },
          select: { bookingNo: true, status: true, funnelStage: true, createdAt: true, bookingDate: true,
            projectName: true, building: true, floor: true, unit: true, roomType: true,
            sellingPrice: true, bookingFee: true, deposit: true, paymentMethod: true,
            customerName: true, customerPhone: true, dealType: true, dealName: true, note: true,
            lostReason: true, nextFollowUpAt: true, contractNo: true, contractDate: true,
            agencyId: true, saleId: true, closerId: true, dataSource: true },
        });
        if (!b) return null;
        // Booking keeps ids, not relations — same resolve-by-id the feed does
        const bkUserIds = [b.saleId, b.closerId].filter(Boolean) as string[];
        const [bkAgency, bkUsers] = await Promise.all([
          b.agencyId ? this.prisma.agency.findUnique({ where: { id: b.agencyId }, select: { name: true, code: true } }).catch(() => null) : null,
          bkUserIds.length ? this.prisma.user.findMany({ where: { id: { in: bkUserIds } }, select: { id: true, name: true, photoUrl: true } }).catch(() => []) : [],
        ]);
        const bkUserList = bkUsers as { id: string; name: string; photoUrl: string | null }[];
        const bkName = new Map(bkUserList.map((u) => [u.id, u.name]));
        const bkSale = b.saleId ? bkUserList.find((u) => u.id === b.saleId) : undefined;
        const money = (v: unknown) => (v == null ? null : `THB ${Number(v).toLocaleString()}`);
        return {
          kind: 'booking',
          title: `Booking · ${b.status}`,
          from: from({ kind: 'booking', dataSource: b.dataSource }, { actor: bkSale?.name }),
          actor: bkSale?.name,
          actorPhoto: bkSale?.photoUrl ?? null,
          occurredAt: b.createdAt,
          link: `/deals?open=${id}`,
          context: {
            ...(b.bookingNo ? { 'Booking no.': b.bookingNo } : {}),
            ...(b.dealName ? { Deal: b.dealName } : {}),
            Status: b.status ?? '—',
            ...(b.funnelStage ? { Stage: b.funnelStage } : {}),
            ...(b.dealType ? { 'Deal type': b.dealType } : {}),
            Agency: bkAgency?.name ?? '—',
            ...(bkAgency?.code ? { 'Agency code': bkAgency.code } : {}),
            Sales: (b.saleId ? bkName.get(b.saleId) : null) ?? '—',
            ...(b.closerId && bkName.get(b.closerId) ? { Closer: bkName.get(b.closerId) as string } : {}),
            Customer: b.customerName ?? '—',
            ...(b.customerPhone ? { Phone: b.customerPhone } : {}),
            Unit: [b.projectName, b.building, b.floor, b.unit, b.roomType].filter(Boolean).join(' · ') || '—',
            ...(money(b.sellingPrice) ? { 'Selling price': money(b.sellingPrice) as string } : {}),
            ...(money(b.bookingFee) ? { 'Booking fee': money(b.bookingFee) as string } : {}),
            ...(money(b.deposit) ? { Deposit: money(b.deposit) as string } : {}),
            ...(b.paymentMethod ? { 'Payment method': b.paymentMethod } : {}),
            ...(b.bookingDate ? { 'Booking date': b.bookingDate.toISOString().slice(0, 10) } : {}),
            ...(b.contractNo ? { 'Contract no.': b.contractNo } : {}),
            ...(b.contractDate ? { 'Contract date': b.contractDate.toISOString().slice(0, 10) } : {}),
            ...(b.nextFollowUpAt ? { 'Next follow-up': b.nextFollowUpAt.toISOString().slice(0, 10) } : {}),
            ...(b.lostReason ? { 'Lost reason': b.lostReason } : {}),
            ...(b.note ? { Note: b.note } : {}),
          },
        };
      },
      dep: async () => {
        const d = await this.prisma.agencyDeposit.findUnique({
          where: { id },
          select: { createdAt: true, depositAmount: true, depositCurrency: true, depositDate: true,
            depositStatus: true, paymentMethod: true, bankAccount: true, transferReference: true,
            refundAmount: true, refundDate: true, refundReason: true, agreementNo: true, releasedAt: true,
            lastFollowupDate: true, attachments: true,
            lead: { select: { agencyName: true, contactPerson: true, phone: true } } },
        });
        if (!d) return null;
        const cur = d.depositCurrency ?? 'THB';
        const files = Array.isArray(d.attachments) ? d.attachments.length : 0;
        return {
          kind: 'deposit',
          title: `Deposit · ${d.depositStatus}`,
          from: from({ kind: 'deposit' }),
          occurredAt: d.createdAt,
          // The only one still pointing at a list, and deliberately: `DepositTrackingPage` has
          // no detail route and reads no `?open=`, so there is nothing to link to. Inventing a
          // URL that the page ignores would look fixed and behave exactly as it does now.
          link: '/deposits',
          context: {
            Agency: d.lead?.agencyName ?? '—',
            ...(d.lead?.contactPerson ? { Contact: d.lead.contactPerson } : {}),
            ...(d.lead?.phone ? { Phone: d.lead.phone } : {}),
            Status: d.depositStatus ?? '—',
            Amount: `${cur} ${Number(d.depositAmount).toLocaleString()}`,
            ...(d.depositDate ? { 'Deposit date': d.depositDate.toISOString().slice(0, 10) } : {}),
            ...(d.paymentMethod ? { 'Payment method': d.paymentMethod } : {}),
            ...(d.bankAccount ? { 'Bank account': d.bankAccount } : {}),
            ...(d.transferReference ? { Reference: d.transferReference } : {}),
            ...(d.agreementNo ? { 'Agreement no.': d.agreementNo } : {}),
            ...(d.refundAmount == null ? {} : { Refunded: `${cur} ${Number(d.refundAmount).toLocaleString()}` }),
            ...(d.refundDate ? { 'Refund date': d.refundDate.toISOString().slice(0, 10) } : {}),
            ...(d.refundReason ? { 'Refund reason': d.refundReason } : {}),
            ...(d.releasedAt ? { Released: d.releasedAt.toISOString().slice(0, 10) } : {}),
            ...(d.lastFollowupDate ? { 'Last follow-up': d.lastFollowupDate.toISOString().slice(0, 10) } : {}),
            Attachments: String(files),
          },
        };
      },
    };
    const found = await loaders[prefix]?.().catch(() => null);
    if (found) return found;
    throw new NotFoundException('No extra detail for this item');
  }

  // ── Comments on a feed item (owner, 2026-11-10) ──────────────────────────────

  /**
   * Who owns a feed item — the person whose work it is, as a USER id.
   *
   * A feed item is not a post: nobody wrote it. It is a record of something somebody did, so the
   * "owner" is the actor, and each kind keeps that person in a different column. Resolved here in
   * one place rather than threaded through the eight loaders, which return the shape the dialog
   * renders and have no business also answering "who should be told".
   *
   * Returns null when there is genuinely nobody to notify, and that is a real state, not an error:
   *
   *   - `dep` (deposits) carries no person on the record at all
   *   - an Employee may have `userId = null` — someone with no login account
   *   - the record may have been deleted since the feed item was built
   *
   * Callers must treat null as "save the comment, tell nobody, and SAY so" rather than pretending
   * a notification went out. A comment that silently reaches no one is the failure this feature
   * exists to prevent.
   */
  private async feedOwnerUserId(feedId: string): Promise<string | null> {
    const [prefix, ...rest] = String(feedId).split('-');
    const id = rest.join('-');
    if (!id) return null;
    const q = async <T>(fn: () => Promise<T>): Promise<T | null> => fn().catch(() => null);

    switch (prefix) {
      case 'au': {
        const a = await q(() => this.prisma.auditLog.findUnique({ where: { id }, select: { userId: true } }));
        return a?.userId ?? null;
      }
      case 'ci': {
        const c = await q(() => this.prisma.visitCheckin.findUnique({
          where: { id }, select: { employee: { select: { userId: true } } },
        }));
        return c?.employee?.userId ?? null;
      }
      case 'vr': {
        const r = await q(() => this.prisma.visitReport.findUnique({
          where: { id }, select: { visitPlan: { select: { employee: { select: { userId: true } } } } },
        }));
        return r?.visitPlan?.employee?.userId ?? null;
      }
      case 'ov': {
        // `saleId` and `createdById` on OfficeVisit are USER ids already (the schema says so, and
        // the loader above resolves saleId straight against `user`), so no employee hop here.
        const o = await q(() => this.prisma.officeVisit.findUnique({
          where: { id }, select: { saleId: true, createdById: true },
        }));
        return o?.saleId ?? o?.createdById ?? null;
      }
      case 'bk': {
        const b = await q(() => this.prisma.booking.findUnique({
          where: { id }, select: { saleId: true, createdById: true },
        }));
        return b?.saleId ?? b?.createdById ?? null;
      }
      case 'task': {
        // `Task.assignedToId` is an EMPLOYEE id, not a user id — the one place in this switch
        // where the obvious field is the wrong type.
        const t = await q(() => this.prisma.task.findUnique({
          where: { id }, select: { assignedTo: { select: { userId: true } }, createdById: true },
        }));
        return t?.assignedTo?.userId ?? t?.createdById ?? null;
      }
      case 'ann': {
        const n = await q(() => this.prisma.announcement.findUnique({ where: { id }, select: { authorId: true } }));
        return n?.authorId ?? null;
      }
      case 'cr': {
        // CustomerRecord.createdById is a USER id (the customer tabs write req.user.id)
        const r = await q(() => this.prisma.customerRecord.findUnique({ where: { id }, select: { createdById: true } }));
        return r?.createdById ?? null;
      }
      default:
        return null; // `dep` and anything new: no person on the record
    }
  }

  /** The comments on one feed item, oldest first — the order a conversation reads in. Same sight as the item. */
  async feedComments(feedId: string, viewer: FeedViewer) {
    const [prefix, ...rest] = String(feedId).split('-');
    if (rest.length) await this.assertFeedItem(prefix, rest.join('-'), viewer);
    const rows = await this.prisma.feedComment.findMany({
      where: { feedId },
      orderBy: { createdAt: 'asc' },
      take: 200,
      select: {
        id: true, message: true, createdAt: true,
        user: { select: { id: true, name: true, photoUrl: true } },
      },
    });
    return rows.map((c) => ({
      id: c.id, message: c.message, createdAt: c.createdAt,
      userId: c.user?.id ?? null, userName: c.user?.name ?? 'Unknown', userPhoto: c.user?.photoUrl ?? null,
    }));
  }

  /**
   * Add a comment and tell the item's owner.
   *
   * Returns `notified`, which the screen shows, because the three reasons nobody was told are all
   * ordinary and all invisible otherwise: you commented on your own item, the item has no owner on
   * the record, or an administrator has the notification switched off. Reporting "sent" in those
   * cases would be a lie the reader cannot check.
   */
  async addFeedComment(user: RequestUser, feedId: string, message: string) {
    const text = (message ?? '').trim();
    if (!text) throw new BadRequestException('A message is required');
    if (text.length > 2000) throw new BadRequestException('A comment is at most 2000 characters');
    // The item has to exist. Without this, a typo'd id quietly accumulates comments on a feed
    // item nobody can ever open.
    await this.feedDetail(feedId, user);

    const row = await this.prisma.feedComment.create({
      data: { feedId, userId: user.id, message: text },
    });

    // /home, not /: the root redirects by role and drops the query, so the old link opened nothing.
    const link = `/home?feed=${encodeURIComponent(feedId)}`;
    const ownerId = await this.feedOwnerUserId(feedId);
    let notified = false;
    if (ownerId && ownerId !== user.id) {
      const sent = await this.notif.createInAppFor(
        'feed_comment',
        ownerId,
        'New comment on your activity',
        `${user.name ?? 'Someone'}: ${text.slice(0, 140)}`,
        'feed_comment',
        link,
      );
      notified = !!sent;
    }
    // Everybody already in the conversation hears the reply too, so it can go back and forth
    // (owner, 2026-12-05: "open the activity and we can communicate with the persons about this
    // activity"). Before, only the owner was ever told - so the owner's own answer told nobody.
    const earlier = await this.prisma.feedComment.findMany({
      where: { feedId, userId: { notIn: [user.id, ...(ownerId ? [ownerId] : [])] } },
      select: { userId: true }, distinct: ['userId'], take: 20,
    }).catch(() => [] as { userId: string }[]);
    let others = 0;
    for (const c of earlier) {
      const sent = await this.notif.createInAppFor(
        'feed_comment',
        c.userId,
        'New reply on an activity you commented on',
        `${user.name ?? 'Someone'}: ${text.slice(0, 140)}`,
        'feed_comment',
        link,
      ).catch(() => null);
      if (sent) others += 1;
    }
    this.realtime.emitChange('feed-comments', { feedId });
    return { id: row.id, notified, others };
  }
}
