import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { mainSellerId } from '../assignment/agency-sellers.rules';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService, AuditActionType } from '../audit/audit.service';
import { CatchCron } from '../common/catch-cron';
import { LinkedTaskService } from '../task-link/linked-task.service';
import { RECORD_MESSAGE_SOURCE, closeTaskData, isClosing } from '../task-link/task-link.rules';
import { bangkokToday, businessDayStart, parseDayUTC } from '../common/day-range';
import { WorkVisibilityService, type EmployeeHolder } from '../common/work-visibility';
import { CustomerSightService, NOT_YOUR_AGENCY, agencySightWhere, type Sight } from '../common/customer-sight';
import type { RoleHolder } from '../common/role-access';
import {
  NEW_AGENCY_STAGES, ONBOARDING_AUTO_TASKS, autoStartSkip, autoTaskPlan, autoTaskTitle, autoTaskWhere, dueDay,
  needsAutoStart, sellerFor, skipStillApplies, transferredOnboardingSeller, unlinkedAutoTaskIds,
} from './onboarding-auto.rules';
import {
  AGREEMENT_STAGES, AgreementStage, BANK_ACCOUNT_TYPES, ChecklistItem,
  DOC_KEYS, ONBOARDING_DOCS, ONBOARDING_PHASES, MandatorySummary, OnboardingStatus,
  buildMandatory, computeStatus, currentPhase,
} from './onboarding-catalogue';
import { activeTopics, type ChecklistTopicRow } from './onboarding-checklist.rules';
import { agencyChatLinks } from './onboarding-agency.rules';
import {
  NOT_STARTED_CAP, PIPELINE_MONTHS, buildPipeline, pageFiltersOf, validDay, windowStart, type PipelineOpts,
} from './onboarding-pipeline.rules';
import {
  calendarEntries, followUpOwed, itemStamps, phaseDoneDays, sortEntries, type CalendarEntry, type CalendarOnboarding,
} from './onboarding-calendar.rules';
import { visible } from '../inbox/inbox.rules';
import {
  OnboardingActor, assertCan, can, capabilities, resolveOnboardingRole,
} from './onboarding-permissions';
import {
  ParticipantRow, appearsInHistoryOf, normaliseParticipants, participantCountError,
} from './onboarding-participants.rules';
import {
  ONBOARDING_PLAN_SOURCE, ONBOARDING_TASK_TAG, assignedByOf, eventText, matrixCells, planChecklist, planDescription, planPeople,
  planStep, planTaskTitle, sellerIdsIn, withSellerNames, type AssignRow,
} from './onboarding-work.rules';

/** entity ที่ใช้ใน audit_logs — ตัวนับ Waiting Agency อ่านจากที่นี่ */
export const ONBOARDING_ENTITY = 'agency_onboarding';

/**
 * ชนิดเหตุการณ์ที่หน้า Audit Log แสดง — เก็บใน metadata.kind
 * AuditAction เป็น enum ของฐานข้อมูลที่ใช้ร่วมทั้งระบบ จึง map ลงค่าที่มีอยู่แล้ว
 * ไม่เพิ่มค่าใน enum (จะเป็นการแก้ของเดิม)
 */
export type EventKind = 'started' | 'uploaded' | 'verified' | 'rejected' | 'changed' | 'assigned' | 'completed';
const ACTION_OF: Record<EventKind, AuditActionType> = {
  started: 'create', uploaded: 'create', verified: 'approve',
  rejected: 'update', changed: 'update', assigned: 'assign', completed: 'approve',
};

/** เหตุการณ์ที่รีเซ็ตตัวนับ Waiting Agency — มีสองอย่างเท่านั้น */
const RESETS: EventKind[] = ['uploaded'];

interface ChecklistState { done: boolean; at?: string; by?: string }

/** The signed-in person a request is for: whose agencies they may see (common/customer-sight.ts). */
export type OnboardingViewer = RoleHolder & EmployeeHolder;
type ChecklistMap = Record<string, ChecklistState>;

const str = (v: unknown) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim());

/** The agency fields the mandatory items are worked out from, for many agencies at once. */
const SUMMARY_AGENCY = {
  id: true, code: true, name: true, phone: true, email: true, ownerName: true,
  isNewAgency: true, lastSaleDate: true, lastUnitsSold: true, totalUnitsSold: true,
  officeType: true, province: true, zone: true, address: true, latitude: true, longitude: true,
  photos: true, numSalesAgents: true, existingRelationship: true,
  facebook: true, instagram: true, tiktok: true, linkedin: true, otherSocial: true,
  // when the agency was added: New Acquisition's board places agencies by it (2026-12-26)
  createdAt: true,
} as const;

/** A read that is extra to a page: a failure, or a test double without it, gives the fallback, not an error. */
const extra = <T>(read: () => Promise<T>, fallback: T): Promise<T> => Promise.resolve().then(read).catch(() => fallback);

/** A card of the board's Not started column: an agency added in the window with no onboarding yet. */
export interface PipelineNotStartedCard {
  agencyId: string;
  agencyName: string;
  agencyCode: string;
  province: string | null;
  addedAt: Date;
  approvalStatus: string;
  agencyStatus: string;
  employeeId: string | null;
  employeeName: string;
}

/** A seller was given an onboarding's plan task: told by the notification service, which registers here. */
export interface PlanTaskOpened { employeeId: string; agencyId: string; agencyName: string; taskId: string }

/** Someone, as a card shows them: their login (for the face) and their name. */
export interface CardPerson { userId: string | null; name: string | null }

/** What a card and the detail page show about an onboarding's people and its last event (owner, 2026-12-10). */
export interface OnboardingPeople {
  sellerUserId: string | null;
  assignedBy: (CardPerson & { via: 'onboarding' | 'assignment' | 'started' }) | null;
  lastEvent: { at: Date; text: string; by: CardPerson | null } | null;
  /** Questions in the chat the seller has not answered yet (open question tasks). */
  openQuestions: number;
}

@Injectable()
export class AgencyOnboardingService {
  private readonly logger = new Logger(AgencyOnboardingService.name);

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    // Optional so the specs that construct this service by hand still can.
    @Optional() private linked?: LinkedTaskService,
  ) {
    // The plan task closes with the onboarding, never by hand: see `planTaskHandler`.
    this.linked?.register(ONBOARDING_PLAN_SOURCE, this.planTaskHandler());
  }

  private readonly planListeners: Array<(e: PlanTaskOpened) => Promise<unknown>> = [];

  /**
   * Told whenever a seller is given an onboarding's plan task. The notification service registers here to
   * ring them: it already depends on this service, so this one cannot depend on it.
   */
  onPlanTaskOpened(listener: (e: PlanTaskOpened) => Promise<unknown>) {
    this.planListeners.push(listener);
  }

  /** Built here rather than injected, so the specs that construct this service by hand still can. */
  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= new CustomerSightService(this.prisma, new WorkVisibilityService(this.prisma)));
  }

  /**
   * Which onboardings this person may see (owner, 2026-12-10: "every seller can only see this
   * customer and agency list"). A manager, super_admin or admin: every one. Anybody else: those of
   * the agencies in their sight (assigned to them, on a deal of theirs, their team's if they lead
   * it) and those they run or took part in (`employeeId` / participants - the seller's own
   * onboardings, kept even after the agency moves on). `null` = no limit.
   *
   * This includes Agency Support: the owner's rule names no exception for them. If they must keep
   * the whole onboarding queue (they verify documents and bank details), that is an owner decision,
   * made here and in `assertSees`, nowhere else.
   */
  private async onboardingScope(s: Sight): Promise<Prisma.AgencyOnboardingPhaseWhereInput | null> {
    if (s.all) return null;
    const agencies = await this.prisma.agency.findMany({ where: agencySightWhere(s) ?? {}, select: { id: true } });
    const or: Prisma.AgencyOnboardingPhaseWhereInput[] = [{ agencyId: { in: agencies.map((a) => a.id) } }];
    if (s.employeeIds.length) {
      or.push({ employeeId: { in: s.employeeIds } });
      or.push({ participants: { some: { employeeId: { in: s.employeeIds } } } });
    }
    return { OR: or };
  }

  /** May this person open this agency's onboarding? The question every `:agencyId` route asks. */
  async assertSees(viewer: OnboardingViewer, agencyId: string): Promise<void> {
    const s = await this.sight.sightFor(viewer);
    if (s.all) return;
    const where = agencySightWhere(s);
    const [agency, mine] = await Promise.all([
      this.prisma.agency.findFirst({ where: { AND: [{ id: agencyId }, where ?? {}] }, select: { id: true } }),
      s.employeeIds.length
        ? this.prisma.agencyOnboardingPhase.findFirst({
            where: {
              agencyId,
              OR: [{ employeeId: { in: s.employeeIds } }, { participants: { some: { employeeId: { in: s.employeeIds } } } }],
            },
            select: { id: true },
          })
        : Promise.resolve(null),
    ]);
    if (!agency && !mine) throw new ForbiddenException(NOT_YOUR_AGENCY);
  }

  /** {@link actorOf}, after {@link assertSees} - for every route about one agency's onboarding. */
  async actorFor(user: OnboardingViewer & { id: string; role?: string; employeeId?: string }, agencyId: string): Promise<OnboardingActor> {
    await this.assertSees(user, agencyId);
    return this.actorOf(user);
  }

  // ── actor ────────────────────────────────────────────────────
  /**
   * สร้าง actor จาก user — ตัดสินจาก user.role (สิทธิ์ถาวร) ไม่ใช่ activeRole
   * ดูเหตุผลใน onboarding-permissions.ts
   */
  async actorOf(user: { id: string; role?: string; employeeId?: string }): Promise<OnboardingActor> {
    const emp = user.employeeId
      ? await this.prisma.employee.findUnique({ where: { id: user.employeeId }, select: { position: true } }).catch(() => null)
      : null;
    return {
      userId: user.id,
      employeeId: user.employeeId ?? null,
      role: resolveOnboardingRole(user.role, emp?.position),
    };
  }

  // ── audit ────────────────────────────────────────────────────
  private async logEvent(
    actor: OnboardingActor, agencyId: string, kind: EventKind,
    field: string, before: unknown, after: unknown,
  ) {
    await this.audit.log(actor.userId, ACTION_OF[kind], ONBOARDING_ENTITY, agencyId, {
      kind, field,
      before: before === undefined ? null : before,
      after: after === undefined ? null : after,
      role: actor.role,
      // ตัวนับ Waiting Agency หาแถวนี้ — เห็นชัดใน log ว่าเหตุการณ์ไหนนับเป็นความคืบหน้า
      resets: RESETS.includes(kind),
    });
  }

  /** ติ๊ก/ปลดติ๊ก checklist ก็รีเซ็ตตัวนับ — แยกออกมาเพราะ kind เป็น 'changed' */
  private async logChecklistEvent(actor: OnboardingActor, agencyId: string, label: string, done: boolean) {
    await this.audit.log(actor.userId, 'update', ONBOARDING_ENTITY, agencyId, {
      kind: 'changed', field: `Checklist · ${label}`,
      before: done ? 'Not done' : 'Done', after: done ? 'Done' : 'Not done',
      role: actor.role, resets: true,
    });
  }

  /** เวลาเหตุการณ์ล่าสุดที่รีเซ็ตตัวนับ — อ่านจาก audit log ไม่เก็บฟิลด์เวลาในตาราง onboarding */
  private async lastProgressAt(agencyIds: string[]): Promise<Map<string, Date>> {
    if (!agencyIds.length) return new Map();
    const rows = await this.prisma.$queryRaw<{ entity_id: string; last_at: Date }[]>`
      SELECT "entity_id", MAX("created_at") AS last_at
        FROM "audit_logs"
       WHERE "entity" = ${ONBOARDING_ENTITY}
         AND "entity_id" = ANY(${agencyIds})
         AND "metadata"->>'resets' = 'true'
       GROUP BY "entity_id"`.catch(() => []);
    return new Map(rows.map((r) => [r.entity_id, r.last_at]));
  }

  /**
   * The newest audit event of each of these onboardings. A GROUP BY for the times, then those rows
   * only: Prisma's `distinct` would read every event of every onboarding and drop the rest in memory.
   */
  private async newestEvents(agencyIds: string[]) {
    const newest = await this.prisma.auditLog.groupBy({
      by: ['entityId'], where: { entity: ONBOARDING_ENTITY, entityId: { in: agencyIds } }, _max: { createdAt: true },
    });
    const pairs = newest.flatMap((n) => (n.entityId && n._max.createdAt ? [{ entityId: n.entityId, createdAt: n._max.createdAt }] : []));
    if (!pairs.length) return [];
    return this.prisma.auditLog.findMany({
      where: { entity: ONBOARDING_ENTITY, OR: pairs },
      select: { userId: true, createdAt: true, entityId: true, metadata: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Who is on each onboarding and what happened last, for the cards and the detail page (owner,
   * 2026-12-10: the seller's face, the face of whoever assigned them, the last activity and by whom).
   * A handful of reads for the whole page, whatever its length.
   */
  async peopleOf(
    rows: { agencyId: string; employeeId?: string | null; createdById?: string | null }[],
  ): Promise<Map<string, OnboardingPeople>> {
    const out = new Map<string, OnboardingPeople>();
    if (!rows.length) return out;
    const ids = rows.map((r) => r.agencyId);
    const sellerIds = [...new Set(rows.map((r) => r.employeeId).filter((v): v is string => !!v))];
    const [sellers, assigns, lasts, questions] = await Promise.all([
      extra(() => this.prisma.employee.findMany({ where: { id: { in: sellerIds } }, select: { id: true, userId: true } }), [] as { id: string; userId: string | null }[]),
      // what says who put the seller there: the onboarding's own "Assigned Seller" events, and the
      // agency's assignments (assignment.service / assignment-audit.ts)
      extra(() => this.prisma.auditLog.findMany({
        where: { action: 'assign', entityId: { in: ids }, entity: { in: [ONBOARDING_ENTITY, 'agency'] } },
        select: { userId: true, createdAt: true, entity: true, entityId: true, metadata: true },
        orderBy: { createdAt: 'desc' }, take: 5000,
      }), [] as (AssignRow & { entityId: string | null })[]),
      // the newest event of each onboarding, of any kind: a chat message too
      extra(() => this.newestEvents(ids), [] as { userId: string | null; createdAt: Date; entityId: string | null; metadata: unknown }[]),
      extra(() => this.prisma.task.findMany({
        where: { onboardingId: { in: ids }, tag: ONBOARDING_TASK_TAG, sourceType: RECORD_MESSAGE_SOURCE, status: { notIn: ['done', 'cancelled'] } },
        select: { onboardingId: true },
      }), [] as { onboardingId: string | null }[]),
    ]);
    const loginOf = new Map(sellers.map((e) => [e.id, e.userId]));
    const by = new Map<string, ReturnType<typeof assignedByOf>>();
    const last = new Map<string, (typeof lasts)[number]>();
    for (const r of rows) {
      by.set(r.agencyId, assignedByOf(r, assigns.filter((a) => a.entityId === r.agencyId)));
    }
    for (const l of lasts) if (l.entityId && !last.has(l.entityId)) last.set(l.entityId, l);
    const userIds = [...new Set([
      ...[...by.values()].map((b) => b?.userId), ...[...last.values()].map((l) => l.userId),
    ].filter((v): v is string => !!v))];
    const names = await extra(() => this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }), [] as { id: string; name: string | null }[]);
    const nameOf = (id: string | null | undefined) => (id ? names.find((u) => u.id === id)?.name ?? null : null);
    const sellerNameOf = await this.employeeNamesIn([...last.values()].map((l) => l.metadata));
    for (const r of rows) {
      const b = by.get(r.agencyId);
      const l = last.get(r.agencyId);
      out.set(r.agencyId, {
        sellerUserId: r.employeeId ? loginOf.get(r.employeeId) ?? null : null,
        assignedBy: b ? { userId: b.userId, name: nameOf(b.userId), via: b.via } : null,
        lastEvent: l ? { at: l.createdAt, text: eventText(withSellerNames(l.metadata, sellerNameOf)), by: l.userId ? { userId: l.userId, name: nameOf(l.userId) } : null } : null,
        openQuestions: questions.filter((q) => q.onboardingId === r.agencyId).length,
      });
    }
    return out;
  }

  /** Names for the employee ids old "Assigned Seller" events carry (see `sellerIdsIn`). One read, none when there are none. */
  private async employeeNamesIn(metadatas: unknown[]): Promise<(id: string) => string | null> {
    const ids = [...new Set(metadatas.flatMap((m) => sellerIdsIn(m)))];
    if (!ids.length) return () => null;
    const rows = await extra(() => this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }), [] as { id: string; name: string | null }[]);
    const map = new Map(rows.map((e) => [e.id, e.name]));
    return (id) => map.get(id) ?? null;
  }

  /**
   * A seller's onboardings on their Agency Matrix (owner, 2026-12-10: "what is marked in onboarding needs
   * to show in the agency matrix page also, as the plan of the seller"). The onboardings they run or take
   * part in; for each its phase and progress, the days in the window items were done, and today as
   * planned while it is open. `agencies` are their rows, for an agency the matrix does not list yet.
   */
  async onMatrix(employeeId: string, days: string[], today: string = bangkokToday()) {
    const rows = await this.prisma.agencyOnboardingPhase.findMany({
      where: { OR: [{ employeeId }, { participants: { some: { employeeId } } }] },
    });
    if (!rows.length || !days.length) return { agencies: [], rows: [], cells: [] };
    const ids = rows.map((r) => r.agencyId);
    const first = parseDayUTC(days[0]);
    const last = parseDayUTC(days[days.length - 1]);
    const [progress, events, agencies] = await Promise.all([
      this.progressFor(rows),
      first && last
        ? this.prisma.auditLog.findMany({
            where: {
              entity: ONBOARDING_ENTITY, entityId: { in: ids },
              createdAt: { gte: businessDayStart(first), lt: businessDayStart(new Date(last.getTime() + 86400000)) },
            },
            select: { entityId: true, createdAt: true, metadata: true, user: { select: { name: true } } },
            orderBy: { createdAt: 'asc' }, take: 3000,
          })
        : Promise.resolve([]),
      this.prisma.agency.findMany({
        where: { id: { in: ids } },
        select: { id: true, code: true, name: true, phone: true, latitude: true, longitude: true, gradeRelationship: true, isFocus: true, officeType: true },
      }),
    ]);
    const cells = matrixCells(
      events.map((e) => ({ entityId: e.entityId, createdAt: e.createdAt, metadata: e.metadata, who: e.user?.name ?? null })),
      rows, days, today, (at) => bangkokToday(at),
    );
    return { agencies, rows: progress, cells };
  }

  /** Phase and progress of some onboardings, worked out as the list works them out. */
  private async progressFor(rows: { agencyId: string; checklist: Prisma.JsonValue; completedAt: Date | null; employeeId: string | null }[]) {
    const ids = rows.map((r) => r.agencyId);
    const [agencies, docs, banks, topics] = await Promise.all([
      this.prisma.agency.findMany({ where: { id: { in: ids } }, select: SUMMARY_AGENCY }),
      this.prisma.agencyOnboardingDocument.findMany({ where: { agencyId: { in: ids } }, select: { agencyId: true, docKey: true, status: true } }),
      this.prisma.agencyOnboardingBank.findMany({ where: { agencyId: { in: ids } }, select: { agencyId: true, accountType: true, accountNumber: true } }),
      this.checklistTopics(),
    ]);
    return rows.flatMap((r) => {
      const agency = agencies.find((a) => a.id === r.agencyId);
      if (!agency) return [];
      const summary = this.summaryOf(agency as never, docs.filter((d) => d.agencyId === r.agencyId), banks.find((b) => b.agencyId === r.agencyId) ?? null, this.checklistOf(r), topics);
      const phase = r.completedAt ? 7 : currentPhase(summary);
      return [{
        agencyId: r.agencyId, employeeId: r.employeeId, phase, phaseName: ONBOARDING_PHASES.find((p) => p.no === phase)?.name ?? '',
        pct: summary.pct, done: summary.done, total: summary.total, completed: !!r.completedAt,
        nextAction: summary.outstanding[0]?.label ?? 'All mandatory items complete',
      }];
    });
  }

  // ── loading ──────────────────────────────────────────────────
  private async loadAgency(agencyId: string) {
    const agency = await this.prisma.agency.findUnique({
      where: { id: agencyId },
      select: {
        id: true, code: true, name: true, phone: true, email: true, ownerName: true,
        website: true, taxId: true, whatsapp: true, lineId: true, lineOa: true,
        communicationPreference: true, status: true, isNewAgency: true,
        lastSaleDate: true, lastUnitsSold: true, totalUnitsSold: true, sellsOurProjects: true,
        officeType: true, province: true, zone: true, address: true, latitude: true, longitude: true,
        locationLink: true, photos: true, numSalesAgents: true, existingRelationship: true,
        facebook: true, instagram: true, tiktok: true, linkedin: true, otherSocial: true, youtube: true,
        // the agency's group chat, one of its chats the page links to (2026-12-15, #44)
        groupChatLink: true,
      },
    });
    if (!agency) throw new NotFoundException('Agency not found');
    return agency;
  }

  /**
   * The agency's chats in the Inbox, for the page's link to them (owner, 2026-12-15, #44: "a link to its
   * chats"). Only what a link needs - the channel, the name, when it last moved and where it opens. Who
   * may READ a chat is still the Inbox's own question (inbox-space.service.ts), asked when it opens; the
   * caller has already been asked whether they may see this agency (`assertSees`).
   */
  async chats(agencyId: string) {
    const rows = await extra(() => this.prisma.inboxConversation.findMany({
      where: { AND: [visible(), { agencyId }] },
      select: { id: true, channel: true, name: true, contactType: true, lastAt: true, groupKind: true },
      orderBy: { lastAt: 'desc' }, take: 10,
    }), [] as { id: string; channel: string; name: string | null; contactType: string; lastAt: Date; groupKind: string | null }[]);
    return { inbox: agencyChatLinks(rows) };
  }

  private async loadParts(agencyId: string) {
    const [row, docs, bank, agreement] = await Promise.all([
      this.prisma.agencyOnboardingPhase.findUnique({ where: { agencyId } }),
      this.prisma.agencyOnboardingDocument.findMany({ where: { agencyId } }),
      this.prisma.agencyOnboardingBank.findUnique({ where: { agencyId } }),
      this.prisma.agencyOnboardingAgreement.findUnique({ where: { agencyId } }),
    ]);
    return { row, docs, bank, agreement };
  }

  private checklistOf(row: { checklist: Prisma.JsonValue } | null): ChecklistMap {
    return ((row?.checklist ?? {}) as unknown as ChecklistMap) || {};
  }

  /**
   * The checklist topics as managers keep them (owner, 2026-12-15, #44), read once per request. The
   * ticks on an onboarding are stored by topic key and are matched to these rows as they are; while the
   * table is not there yet (or a test double has no such model) this is the fixed list.
   */
  async checklistTopics(): Promise<ChecklistItem[]> {
    const rows = await extra(() => this.prisma.onboardingChecklistTopic.findMany({
      select: { id: true, key: true, label: true, phase: true, section: true, mandatory: true, sortOrder: true, retiredAt: true },
    }), [] as ChecklistTopicRow[]);
    return activeTopics(rows);
  }

  private summaryOf(
    agency: Awaited<ReturnType<AgencyOnboardingService['loadAgency']>>,
    docs: { docKey: string; status: string }[],
    bank: { accountType: string | null; accountNumber: string | null } | null,
    checklist: ChecklistMap,
    topics: ChecklistItem[],
  ): MandatorySummary {
    const docStatus: Record<string, string> = {};
    for (const d of docs) docStatus[d.docKey] = d.status;
    const done: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(checklist)) done[k] = !!v?.done;
    return buildMandatory({ agency, docStatus, bank, checklist: done, topics });
  }

  /** สร้างแถว onboarding ถ้ายังไม่มี — เรียกก่อนทุกการเขียน */
  private async ensureRow(agencyId: string, actor: OnboardingActor) {
    const existing = await this.prisma.agencyOnboardingPhase.findUnique({ where: { agencyId } });
    if (existing) return existing;
    await this.loadAgency(agencyId); // ยืนยันว่า agency มีจริง
    const created = await this.prisma.agencyOnboardingPhase.create({
      data: { agencyId, createdById: actor.userId },
    });
    await this.logEvent(actor, agencyId, 'started', 'Onboarding', null, 'New');
    return created;
  }

  // ── dashboard ────────────────────────────────────────────────
  async list(
    actor: OnboardingActor,
    opts: { status?: string; sellerId?: string; phase?: string; q?: string; from?: string; to?: string } = {},
    viewer?: OnboardingViewer,
  ) {
    // The caller's sight (2026-12-10); the stats below are counted from these rows, so they match.
    const scoped = viewer ? await this.onboardingScope(await this.sight.sightFor(viewer)) : null;
    const rows = await this.prisma.agencyOnboardingPhase.findMany({
      ...(scoped ? { where: scoped } : {}),
      orderBy: { updatedAt: 'desc' },
      // FR13 — an onboarding belongs to its primary seller AND to everyone who took part, so the
      // per-person filter below needs both. Without this a participant filtering by their own
      // name sees an empty dashboard for a session they ran.
      include: { participants: { select: { employeeId: true } } },
    });
    const agencyIds = rows.map((r) => r.agencyId);
    const empIds = [
      ...rows.map((r) => r.employeeId).filter(Boolean) as string[],
      // `?? []` on purpose: the relation is requested by the `include` above, but several
      // callers and test doubles hand back a bare phase row, and a missing relation must not
      // take the whole dashboard down over a list that is empty in almost every case.
      ...rows.flatMap((r) => (r.participants ?? []).map((p) => p.employeeId)),
    ];

    const [agencies, emps, docs, banks, lastMap, topics] = await Promise.all([
      this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: SUMMARY_AGENCY }),
      this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }),
      this.prisma.agencyOnboardingDocument.findMany({
        where: { agencyId: { in: agencyIds } }, select: { agencyId: true, docKey: true, status: true },
      }),
      this.prisma.agencyOnboardingBank.findMany({
        where: { agencyId: { in: agencyIds } }, select: { agencyId: true, accountType: true, accountNumber: true },
      }),
      this.lastProgressAt(agencyIds),
      this.checklistTopics(),
    ]);
    const people = await this.peopleOf(rows);

    const aMap = new Map(agencies.map((a) => [a.id, a]));
    const eMap = new Map(emps.map((e) => [e.id, e.name]));
    const dMap = new Map<string, { docKey: string; status: string }[]>();
    for (const d of docs) dMap.set(d.agencyId, [...(dMap.get(d.agencyId) ?? []), d]);
    const bMap = new Map(banks.map((b) => [b.agencyId, b]));

    const now = new Date();
    let items = rows.flatMap((r) => {
      const agency = aMap.get(r.agencyId);
      if (!agency) return [];
      const summary = this.summaryOf(
        agency as never, dMap.get(r.agencyId) ?? [], bMap.get(r.agencyId) ?? null, this.checklistOf(r), topics,
      );
      const status = computeStatus(r.completedAt, lastMap.get(r.agencyId) ?? null, now);
      const phase = r.completedAt ? 7 : currentPhase(summary);
      return [{
        id: r.id,
        agencyId: r.agencyId,
        agencyName: agency.name,
        agencyCode: agency.code,
        employeeId: r.employeeId,
        employeeName: r.employeeId ? eMap.get(r.employeeId) ?? '' : '',
        // FR13 — the others who took part. One onboarding, shown to each of them.
        participantIds: (r.participants ?? []).map((p) => p.employeeId),
        participantNames: (r.participants ?? []).map((p) => eMap.get(p.employeeId) ?? '').filter(Boolean),
        status,
        phase,
        phaseName: ONBOARDING_PHASES.find((p) => p.no === phase)?.name ?? '',
        done: summary.done,
        total: summary.total,
        pct: summary.pct,
        nextAction: summary.outstanding[0]?.label ?? 'All mandatory items complete',
        lastActivityAt: lastMap.get(r.agencyId) ?? null,
        completedAt: r.completedAt,
        // New Acquisition's board (2026-12-26): where the agency is, and when it was added
        province: agency.province ?? null,
        addedAt: agency.createdAt ?? null,
        // the card's faces, its last event and the questions waiting for the seller (owner, 2026-12-10)
        ...(people.get(r.agencyId) ?? { sellerUserId: null, assignedBy: null, lastEvent: null, openQuestions: 0 }),
      }];
    });

    const stats = {
      total: items.length,
      new: items.filter((i) => i.status === 'new').length,
      in_progress: items.filter((i) => i.status === 'in_progress').length,
      waiting_agency: items.filter((i) => i.status === 'waiting_agency').length,
      need_attention: items.filter((i) => i.status === 'need_attention').length,
      completed: items.filter((i) => i.status === 'completed').length,
    };

    if (opts.status) items = items.filter((i) => i.status === opts.status);
    // FR13 — "mine" means the ones I lead plus the ones I took part in. The rule lives in
    // onboarding-participants.rules.ts so the dashboard and any later query cannot disagree.
    if (opts.sellerId) {
      const who = opts.sellerId;
      items = items.filter((i) => appearsInHistoryOf(who, {
        employeeId: i.employeeId,
        participants: i.participantIds.map((employeeId) => ({ employeeId })),
      }));
    }
    if (opts.phase) items = items.filter((i) => String(i.phase) === opts.phase);
    if (opts.q) {
      const q = opts.q.toLowerCase();
      items = items.filter((i) =>
        i.agencyName.toLowerCase().includes(q) ||
        i.agencyCode.toLowerCase().includes(q) ||
        i.employeeName.toLowerCase().includes(q));
    }
    // Date range (owner, 2026-10-02 — seller and agency could be searched, dates could not). It filters
    // on the last activity, which is what "between these dates" means for an onboarding in progress;
    // one that has never moved is excluded from a range, because it belongs to no date.

    const from = parseDayUTC(opts.from);
    const to = parseDayUTC(opts.to);
    if (from || to) {
      // `lastActivityAt` is a timestamp (an audit row's created_at), so the days are Bangkok days.
      const since = from ? businessDayStart(from) : undefined;
      const until = to ? businessDayStart(new Date(to.getTime() + 86400000)) : undefined;
      items = items.filter((i) => {
        const at = i.lastActivityAt ? new Date(i.lastActivityAt) : null;
        if (!at) return false;
        if (since && at < since) return false;
        if (until && at >= until) return false;
        return true;
      });
    }

    return { stats, items, can: capabilities(actor) };
  }

  /**
   * Agencies → New Acquisition: the onboardings as a board, by phase, with the agencies added in the
   * window that have no onboarding yet in front (owner, 2026-12-26; onboarding-pipeline.rules.ts).
   *
   * The onboardings are `list()`'s rows, so the board and the Onboarding page cannot disagree: the
   * same sight, the same phase, status and progress, the same search and seller filter.
   */
  async pipeline(
    actor: OnboardingActor,
    opts: PipelineOpts = {},
    viewer?: OnboardingViewer,
  ) {
    const today = bangkokToday();
    const q = opts.q?.trim() || undefined;
    const sellerId = opts.sellerId?.trim() || undefined;
    // The Onboarding page's board (owner, 2026-12-31 / 2027-01-02: "the same component, embedded"):
    // its own Status, Phase and Active from/to go to the list as they do for its cards, and every
    // onboarding they let through is on the board.
    const page = opts.mode === 'onboarding';
    const pageFilters = page ? pageFiltersOf(opts) : {};
    // Not started under those filters. An agency with no onboarding has no status and no phase, so
    // picking either leaves the column empty (and not one agency is read for it). Its one date is
    // the day it was added, so Active from/to picks the agencies added in those days; with no From
    // day the window is the usual two months, counted back from To when To is set.
    const notStartedHidden = page && !!(pageFilters.status || pageFilters.phase);
    const from = page ? validDay(pageFilters.from) : null;
    const until = page ? validDay(pageFilters.to) : null;
    const since = from ?? validDay(opts.since) ?? windowStart(until ?? today);
    const { items, can } = await this.list(actor, { q, sellerId, ...pageFilters }, viewer);

    if (notStartedHidden) {
      const columns = buildPipeline(ONBOARDING_PHASES, items, [] as PipelineNotStartedCard[], since, { everyOnboarding: true });
      return {
        since, until, today, months: PIPELINE_MONTHS, columns,
        total: columns.reduce((n, c) => n + c.count, 0), truncated: false, notStartedHidden, can: { start: !!can.reassign },
      };
    }

    // The agencies added since the window opened, in the caller's sight - then those with no onboarding.
    // Read in that order, not "no onboarding" first: the IN list stays the size of two months of agencies.
    const scoped = viewer ? agencySightWhere(await this.sight.sightFor(viewer)) : null;
    const added = await this.prisma.agency.findMany({
      where: {
        createdAt: {
          gte: businessDayStart(parseDayUTC(since)!),
          // the To day counts whole, to its Bangkok midnight
          ...(until ? { lt: businessDayStart(new Date(parseDayUTC(until)!.getTime() + 86400000)) } : {}),
        },
        ...(scoped ? { AND: [scoped] } : {}),
        ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { code: { contains: q, mode: 'insensitive' as const } }] } : {}),
      },
      select: {
        id: true, code: true, name: true, province: true, createdAt: true, approvalStatus: true, status: true,
        assignments: {
          where: { isActive: true },
          select: { employeeId: true, role: true, isActive: true, assignedAt: true, employee: { select: { name: true, position: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: NOT_STARTED_CAP + 1,
    });
    const truncated = added.length > NOT_STARTED_CAP;
    const window = added.slice(0, NOT_STARTED_CAP);
    const started = new Set((await this.prisma.agencyOnboardingPhase.findMany({
      where: { agencyId: { in: window.map((a) => a.id) } }, select: { agencyId: true },
    })).map((r) => r.agencyId));
    const notStarted = window
      .filter((a) => !started.has(a.id))
      .filter((a) => !sellerId || a.assignments.some((s) => s.employeeId === sellerId))
      .map((a): PipelineNotStartedCard => {
        const main = mainSellerId(a.assignments);
        const seller = a.assignments.find((s) => s.employeeId === main) ?? null;
        return {
          agencyId: a.id,
          agencyName: a.name,
          agencyCode: a.code,
          province: a.province ?? null,
          addedAt: a.createdAt,
          approvalStatus: a.approvalStatus,
          agencyStatus: a.status,
          employeeId: seller?.employeeId ?? null,
          employeeName: seller?.employee?.name ?? '',
        };
      });

    const columns = buildPipeline(ONBOARDING_PHASES, items, notStarted, since, { everyOnboarding: page });
    return {
      since,
      /** The Onboarding page's To day, the window's last day (null: up to today). */
      until,
      today,
      months: PIPELINE_MONTHS,
      columns,
      total: columns.reduce((n, c) => n + c.count, 0),
      /** More agencies were added in the window than one board reads; the oldest of them are not shown. */
      truncated,
      /** The Onboarding page picked a Status or Phase, which no not-started agency has. */
      notStartedHidden: false,
      can: { start: !!can.reassign },
    };
  }

  /**
   * The Onboarding page's Calendar view (owner, 2026-12-31; onboarding-calendar.rules.ts): each
   * onboarding the page's filters let through, on its next follow-up, its start, the day each phase
   * was finished and its completion. The onboardings are `list()`'s rows, so the calendar and the
   * cards cannot disagree: the same sight, the same search, Status, Phase and Active from/to.
   */
  async calendar(
    actor: OnboardingActor,
    opts: { q?: string; sellerId?: string; status?: string; phase?: string; from?: string; to?: string } = {},
    viewer?: OnboardingViewer,
  ) {
    const today = bangkokToday();
    const q = opts.q?.trim() || undefined;
    const sellerId = opts.sellerId?.trim() || undefined;
    const { items } = await this.list(actor, { q, sellerId, ...pageFiltersOf(opts) }, viewer);
    const ids = items.map((i) => i.agencyId);
    if (!ids.length) return { today, onboardings: 0, entries: [] as CalendarEntry[], noFollowUp: [] as CalendarOnboarding[] };

    const [rows, agencies, docs, banks, activities, topics] = await Promise.all([
      this.prisma.agencyOnboardingPhase.findMany({
        where: { agencyId: { in: ids } }, select: { agencyId: true, checklist: true, createdAt: true, completedAt: true },
      }),
      this.prisma.agency.findMany({ where: { id: { in: ids } }, select: SUMMARY_AGENCY }),
      this.prisma.agencyOnboardingDocument.findMany({
        where: { agencyId: { in: ids } }, select: { agencyId: true, docKey: true, status: true, verifiedAt: true },
      }),
      this.prisma.agencyOnboardingBank.findMany({
        where: { agencyId: { in: ids } }, select: { agencyId: true, accountType: true, accountNumber: true, updatedAt: true },
      }),
      this.prisma.agencyOnboardingActivity.findMany({
        where: { agencyId: { in: ids } }, select: { agencyId: true, type: true, createdAt: true, nextFollowUp: true },
      }),
      this.checklistTopics(),
    ]);
    const rowOf = new Map(rows.map((r) => [r.agencyId, r]));
    const agencyOf = new Map(agencies.map((a) => [a.id, a]));
    const phaseName = (no: number) => ONBOARDING_PHASES.find((p) => p.no === no)?.name ?? '';

    const entries: CalendarEntry[] = [];
    const noFollowUp: CalendarOnboarding[] = [];
    for (const i of items) {
      const row = rowOf.get(i.agencyId);
      const agency = agencyOf.get(i.agencyId);
      const o: CalendarOnboarding = {
        agencyId: i.agencyId, agencyName: i.agencyName, agencyCode: i.agencyCode, status: i.status,
        phase: i.phase, employeeId: i.employeeId, employeeName: i.employeeName,
      };
      const mineDocs = docs.filter((d) => d.agencyId === i.agencyId);
      const bank = banks.find((b) => b.agencyId === i.agencyId) ?? null;
      const checklist = this.checklistOf(row ?? null);
      const summary = agency ? this.summaryOf(agency as never, mineDocs, bank, checklist, topics) : null;
      const followUp = followUpOwed(activities.filter((a) => a.agencyId === i.agencyId), today, i.status === 'completed');
      if (!followUp) noFollowUp.push(o);
      entries.push(...calendarEntries(o, {
        startedAt: row?.createdAt ?? null,
        completedAt: row?.completedAt ?? null,
        phasesDone: summary
          ? phaseDoneDays(summary.items, itemStamps({ checklist, docs: mineDocs, bankSavedAt: bank?.updatedAt ?? null }))
          : [],
        followUp,
      }, phaseName));
    }
    return { today, onboardings: items.length, entries: sortEntries(entries), noFollowUp };
  }

  /** agency ที่ยังไม่มี onboarding — ใช้ในกล่อง Start Onboarding. The caller's own agencies (2026-12-10). */
  async startable(q?: string, viewer?: OnboardingViewer) {
    const existing = await this.prisma.agencyOnboardingPhase.findMany({ select: { agencyId: true } });
    const skip = existing.map((e) => e.agencyId);
    const scoped = viewer ? agencySightWhere(await this.sight.sightFor(viewer)) : null;
    return this.prisma.agency.findMany({
      where: {
        id: { notIn: skip.length ? skip : ['-'] },
        ...(scoped ? { AND: [scoped] } : {}),
        ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { code: { contains: q, mode: 'insensitive' as const } }] } : {}),
      },
      select: { id: true, code: true, name: true, province: true },
      orderBy: { name: 'asc' },
      take: 30,
    });
  }

  // ── detail ───────────────────────────────────────────────────
  async detail(actor: OnboardingActor, agencyId: string) {
    const agency = await this.loadAgency(agencyId);
    const { row, docs, bank, agreement } = await this.loadParts(agencyId);
    const checklist = this.checklistOf(row);
    const topics = await this.checklistTopics();
    const summary = this.summaryOf(agency, docs, bank, checklist, topics);
    const lastMap = await this.lastProgressAt([agencyId]);
    const status: OnboardingStatus = computeStatus(row?.completedAt, lastMap.get(agencyId) ?? null);
    const seller = row?.employeeId
      ? await this.prisma.employee.findUnique({ where: { id: row.employeeId }, select: { id: true, name: true } })
      : null;
    const onCard = row ? (await this.peopleOf([row])).get(agencyId) ?? null : null;
    const planTask = row
      ? await extra(() => this.prisma.task.findUnique({
          where: { sourceType_sourceId: { sourceType: ONBOARDING_PLAN_SOURCE, sourceId: agencyId } },
          select: { id: true, status: true },
        }), null)
      : null;

    const docMap = new Map(docs.map((d) => [d.docKey, d]));
    const verifierIds = docs.map((d) => d.verifiedById).filter(Boolean) as string[];
    const uploaderIds = docs.map((d) => d.uploadedById).filter(Boolean) as string[];
    const people = await this.prisma.user.findMany({
      where: { id: { in: [...new Set([...verifierIds, ...uploaderIds])] } },
      select: { id: true, name: true },
    });
    const pMap = new Map(people.map((p) => [p.id, p.name]));

    return {
      agency,
      started: !!row,
      status,
      phase: row?.completedAt ? 7 : currentPhase(summary),
      phases: ONBOARDING_PHASES,
      lastActivityAt: lastMap.get(agencyId) ?? null,
      completedAt: row?.completedAt ?? null,
      seller,
      /** The seller's login (their face and the chat), who put them there, the last event, waiting questions. */
      sellerUserId: onCard?.sellerUserId ?? null,
      assignedBy: onCard?.assignedBy ?? null,
      lastEvent: onCard?.lastEvent ?? null,
      openQuestions: onCard?.openQuestions ?? 0,
      /** The seller's "Complete the onboarding plan" task (owner, 2026-12-10). */
      planTask: planTask ?? null,
      /**
       * FR13 - the other sellers who took part. One onboarding, several people; `seller` above is
       * the primary responsible one and is never repeated here.
       */
      participants: row
        ? await this.prisma.agencyOnboardingParticipant.findMany({
            where: { phaseId: row.id },
            select: { employeeId: true, role: true, employee: { select: { id: true, name: true, code: true } } },
            orderBy: { createdAt: 'asc' },
          }).catch(() => [])
        : [],
      data: (row?.data ?? {}) as Record<string, unknown>,
      // the topics as managers keep them; a tick is found by the topic's key, which never changes
      checklist: topics.map((it) => ({
        ...it,
        done: !!checklist[it.key]?.done,
        doneAt: checklist[it.key]?.at ?? null,
      })),
      documents: ONBOARDING_DOCS.map((d) => {
        const rec = docMap.get(d.key);
        return {
          ...d,
          status: rec?.status ?? 'missing',
          fileName: rec?.fileName ?? null,
          hasFile: !!rec?.filePath,
          uploadedBy: rec?.uploadedById ? pMap.get(rec.uploadedById) ?? '' : '',
          uploadedAt: rec?.uploadedAt ?? null,
          verifiedBy: rec?.verifiedById ? pMap.get(rec.verifiedById) ?? '' : '',
          verifiedAt: rec?.verifiedAt ?? null,
          verifyNote: rec?.verifyNote ?? null,
          // คนอัปกับคนยืนยันต้องคนละคน — ให้ frontend disable ปุ่มไว้ด้วย
          canVerify: can(actor, 'verifyDocument') && !!rec?.filePath && rec?.uploadedById !== actor.userId,
        };
      }),
      bank: bank
        ? { ...bank, accountNumber: can(actor, 'verifyBank') ? bank.accountNumber : maskAccount(bank.accountNumber) }
        : null,
      agreement,
      mandatory: summary,
      /** ปุ่ม Complete Onboarding — server ตรวจซ้ำอีกครั้งตอนกด */
      canComplete: can(actor, 'complete') && summary.outstanding.length === 0 && !row?.completedAt,
      can: capabilities(actor),
      role: actor.role,
    };
  }

  async auditTrail(agencyId: string, limit = 200) {
    const rows = await this.prisma.auditLog.findMany({
      where: { entity: ONBOARDING_ENTITY, entityId: agencyId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 500),
      select: { id: true, createdAt: true, metadata: true, user: { select: { name: true } } },
    });
    const sellerNameOf = await this.employeeNamesIn(rows.map((r) => r.metadata));
    return rows.map((r) => {
      const m = (withSellerNames(r.metadata, sellerNameOf) ?? {}) as Record<string, unknown>;
      return {
        id: r.id,
        at: r.createdAt,
        who: r.user?.name ?? 'System',
        role: String(m.role ?? ''),
        kind: String(m.kind ?? 'changed'),
        field: String(m.field ?? ''),
        before: m.before ?? null,
        after: m.after ?? null,
      };
    });
  }

  // ── writes ───────────────────────────────────────────────────
  // ── automatic start (owner, 2026-11-17) ──────────────────────────────────────
  /**
   * Put a new agency on the Onboarding page, give it its seller, and raise its tasks.
   *
   * The one entry point for every way an agency arrives — the form, a bulk upload, an approval,
   * a seller being assigned. See onboarding-auto.rules.ts for the three half-built versions of
   * this that existed before and why none of them reached the page.
   *
   * No `assertCan`: this is the SYSTEM reacting to an agency being created, not a person choosing
   * to start an onboarding. A salesperson who adds an agency has no `reassign` right, and must
   * not need one for the agency they just added to show up. Nothing maps a request onto this
   * method — its callers are other services.
   *
   * Idempotent, and it never takes an onboarding away from anybody: an existing seller is kept,
   * a finished onboarding is left alone.
   */
  async autoStart(agencyId: string, byUserId?: string | null): Promise<{ started: boolean; reason?: string }> {
    const agency = await this.prisma.agency.findUnique({
      where: { id: agencyId },
      select: {
        id: true, name: true, approvalStatus: true, dataScope: true, pipelineStage: true, addedById: true,
        // All of them: the seat goes to the MAIN seller (owner, 2026-12-22), not to whoever was first.
        assignments: { where: { isActive: true }, select: { employeeId: true, role: true, assignedAt: true, employee: { select: { position: true } } } },
      },
    });
    if (!agency) return { started: false, reason: 'not_found' };
    const existing = await this.prisma.agencyOnboardingPhase.findUnique({ where: { agencyId } });
    // A reason not to OPEN an onboarding says nothing about one a person already opened.
    const skip = autoStartSkip(agency);
    if (skip && skipStillApplies(existing)) return { started: false, reason: skip };

    const system: OnboardingActor = { userId: byUserId ?? '', role: 'system_admin' };
    const seller = sellerFor(agency, [mainSellerId(agency.assignments)]);

    if (!existing) {
      await this.prisma.agencyOnboardingPhase.create({
        data: { agencyId, employeeId: seller, createdById: byUserId ?? null },
      });
      await this.logEvent(system, agencyId, 'started', 'Onboarding', null, 'New (automatic)').catch(() => {});
    } else if (!existing.completedAt && !existing.employeeId && seller) {
      // Fill an empty seat. Never replace somebody who is already there: a manager who chose the
      // account manager by hand must not have it overwritten because an assignment row changed.
      await this.prisma.agencyOnboardingPhase.update({ where: { agencyId }, data: { employeeId: seller } });
      // The name, as a hand reassignment logs it - not the employee id (owner, 2026-12-15).
      const name = (await Promise.resolve().then(() => this.prisma.employee.findUnique({ where: { id: seller }, select: { name: true } })).catch(() => null))?.name;
      await this.logEvent(system, agencyId, 'assigned', 'Assigned Seller', null, name || seller).catch(() => {});
    }
    await this.syncAutoTasks(agencyId);
    return { started: !existing };
  }

  /**
   * A seller was just assigned to an agency (called by AssignmentService).
   *
   * This replaces a call to the OLD OnboardingService, which wrote a table no screen reads. The
   * intent is kept and pointed at the live one: an agency that is new gets its onboarding, and an
   * onboarding with nobody on it gets this seller.
   *
   * An agency with no onboarding and a stage that is not "new" is left alone — reassigning a
   * five-year-old agency must not open an onboarding for it.
   */
  async onSellerAssigned(agencyId: string, byUserId?: string | null): Promise<void> {
    const row = await this.prisma.agencyOnboardingPhase.findUnique({ where: { agencyId } });
    const agency = row ? null : await this.prisma.agency.findUnique({ where: { id: agencyId }, select: { pipelineStage: true } });
    if (needsAutoStart(row, agency?.pipelineStage)) await this.autoStart(agencyId, byUserId);
  }

  /**
   * Sellers were just assigned to MANY agencies - a bulk assign from a spreadsheet, the automatic
   * split, a published assignment plan.
   *
   * The same question as `onSellerAssigned`, asked once for all of them: two queries find the
   * agencies it applies to, and only those are started. Most agencies in a bulk assignment are
   * established ones with a finished onboarding or none; looking each up alone would be two
   * queries apiece to do nothing.
   *
   * This exists because every bulk path was without it. An agency uploaded from a spreadsheet got
   * an onboarding with nobody on it (there was no seller yet), and the bulk assign that followed
   * never came back to fill the seat - the owner's upload flow stopped one step short of "auto
   * assigned their seller". Two onboardings on production were in that state the day it was found.
   *
   * Never throws: by the time this runs the assignments have been written.
   */
  async onSellersAssigned(agencyIds: string[], byUserId?: string | null): Promise<number> {
    const ids = [...new Set(agencyIds.filter(Boolean))];
    if (!ids.length) return 0;
    try {
      const rows = await this.prisma.agencyOnboardingPhase.findMany({
        where: { agencyId: { in: ids } }, select: { agencyId: true, completedAt: true },
      });
      const rowOf = new Map(rows.map((r) => [r.agencyId, r]));
      const without = ids.filter((id) => !rowOf.has(id));
      const stages = without.length
        ? await this.prisma.agency.findMany({
            where: { id: { in: without }, pipelineStage: { in: NEW_AGENCY_STAGES } }, select: { id: true, pipelineStage: true },
          })
        : [];
      const stageOf = new Map(stages.map((a) => [a.id, a.pipelineStage]));
      const need = ids.filter((id) => needsAutoStart(rowOf.get(id), stageOf.get(id)));
      for (const id of need) {
        await this.autoStart(id, byUserId).catch((e) =>
          this.logger.warn(`onboarding autoStart(${id}) after a bulk assignment failed: ${(e as Error).message}`),
        );
      }
      return need.length;
    } catch (e) {
      this.logger.warn(`onboarding onSellersAssigned failed for ${ids.length} agencies: ${(e as Error).message}`);
      return 0;
    }
  }

  /**
   * Keep an onboarding's automatic tasks in step with it: raise them once it has a seller, and
   * move the open ones when the seller changes. Finishing the onboarding leaves them alone — see
   * `autoTaskPlan` for why cancelling them would delete real work.
   *
   * The seller on the onboarding and the owner of its tasks are two fields meaning one thing.
   * Every path that changes the first calls this, so they cannot drift.
   */
  /**
   * An agency was transferred from `outgoing` to `incoming`. If its open onboarding belonged to
   * one of the outgoing sellers, it goes with the agency - see `transferredOnboardingSeller`.
   *
   * The system acting on a manager's approval, so no `assertCan`: the manager approved the
   * transfer, not a reassignment screen. Never throws - by the time this runs the assignment has
   * moved, and a failure here must not report the transfer as failed.
   */
  async onAgencyTransferred(agencyId: string, outgoing: string[], incoming: string, byUserId?: string | null): Promise<boolean> {
    try {
      const row = await this.prisma.agencyOnboardingPhase.findUnique({ where: { agencyId } });
      const next = transferredOnboardingSeller(row, outgoing, incoming);
      if (!next || !row) return false;
      await this.prisma.agencyOnboardingPhase.update({ where: { agencyId }, data: { employeeId: next } });
      const names = await this.prisma.employee.findMany({ where: { id: { in: [row.employeeId as string, next] } }, select: { id: true, name: true } });
      const nameOf = new Map(names.map((e) => [e.id, e.name]));
      const system: OnboardingActor = { userId: byUserId ?? '', role: 'system_admin' };
      await this.logEvent(system, agencyId, 'assigned', 'Assigned Seller (agency transferred)',
        nameOf.get(row.employeeId as string) ?? row.employeeId, nameOf.get(next) ?? next).catch(() => {});
      // The open tasks go with it - the same step a hand reassignment takes.
      await this.syncAutoTasks(agencyId);
      return true;
    } catch (e) {
      this.logger.warn(`onboarding transfer(${agencyId}) failed: ${(e as Error).message}`);
      return false;
    }
  }

  async syncAutoTasks(agencyId: string): Promise<void> {
    const row = await this.prisma.agencyOnboardingPhase.findUnique({ where: { agencyId } });
    if (!row) return;
    // Linked ones AND the ones approval raised before they were linked - see `autoTaskWhere`.
    const existing = await this.prisma.task.findMany({
      where: autoTaskWhere(agencyId),
      select: { id: true, status: true, assignedToId: true, onboardingId: true },
    });
    // The older ones are linked now that they have been found: the onboarding can then list and
    // open them, and the next call recognises them by the link rather than by their title.
    const unlinked = unlinkedAutoTaskIds(existing);
    if (unlinked.length) {
      await this.prisma.task.updateMany({ where: { id: { in: unlinked } }, data: { onboardingId: agencyId } });
    }
    const plan = autoTaskPlan(row, existing);

    if (plan.move.length && row.employeeId) {
      await this.prisma.task.updateMany({
        where: { id: { in: plan.move } },
        data: { assignedToId: row.employeeId, assigneeIds: [row.employeeId] },
      });
    }
    if (plan.create && row.employeeId) {
      const agency = await this.prisma.agency.findUnique({ where: { id: agencyId }, select: { name: true } });
      const today = bangkokToday();
      await this.prisma.task.createMany({
        data: ONBOARDING_AUTO_TASKS.map((spec) => ({
          title: autoTaskTitle(spec, agency?.name ?? 'agency'),
          tag: spec.tag,
          priority: spec.priority,
          dueDate: parseDayUTC(dueDay(today, spec.dueInDays)),
          status: 'pending' as const,
          type: 'auto' as const,
          agencyId,
          // What ties the work to the onboarding it is about. The approval flow used to raise
          // these same four with an agency and nothing else, so they could not be listed on the
          // onboarding or opened from it.
          onboardingId: agencyId,
          assignedToId: row.employeeId as string,
          assigneeIds: [row.employeeId as string],
        })),
      });
    }
    // and the one task that stands for the whole onboarding (owner, 2026-12-10)
    await this.syncPlanTask(agencyId).catch((e) => this.logger.warn(`onboarding plan task (${agencyId}): ${(e as Error).message}`));
  }

  // ── the plan task (owner, 2026-12-10) ───────────────────────────────────────
  /**
   * "Every onboarding must show up in the tasks of its seller, so they can follow it and get reminders."
   * One task per onboarding, "Complete the onboarding plan", held by the seller with the participants
   * beside them, its checklist the seven phases. Kept in step by every write on this page, by every
   * change of seller, and once a day for the agency fields edited elsewhere (`syncPlanTasksCron`);
   * closed when the onboarding is completed. No due date: it is reminded about once a day by the 09:00
   * onboarding reminder, never by the overdue nags, which would ring every two hours.
   *
   * Rules in onboarding-work.rules.ts. Returns what it did.
   */
  async syncPlanTask(agencyId: string): Promise<'created' | 'updated' | 'closed' | null> {
    const row = await this.prisma.agencyOnboardingPhase.findUnique({
      where: { agencyId }, include: { participants: { select: { employeeId: true } } },
    });
    if (!row) return null;
    const key = { sourceType_sourceId: { sourceType: ONBOARDING_PLAN_SOURCE, sourceId: agencyId } };
    const task = await this.prisma.task.findUnique({ where: key });
    const step = planStep(row, task);
    if (step === 'none') return null;
    if (step === 'close') {
      await this.prisma.task.update({ where: { id: task!.id }, data: closeTaskData('done', task!) as never });
      return 'closed';
    }
    const agency = await this.loadAgency(agencyId);
    const { docs, bank } = await this.loadParts(agencyId);
    const summary = this.summaryOf(agency, docs, bank, this.checklistOf(row), await this.checklistTopics());
    const seller = row.employeeId as string;
    const people = planPeople(seller, (row.participants ?? []).map((p) => p.employeeId));
    const data = {
      title: planTaskTitle(agency.name),
      description: planDescription(summary, currentPhase(summary)),
      checklist: planChecklist(summary.items, false),
      assignedToId: seller,
      assigneeIds: people,
    };
    if (step === 'create') {
      let made;
      try {
        made = await this.prisma.task.create({
          data: {
            ...data, checklist: data.checklist as never, status: 'pending', type: 'auto', priority: 'medium',
            tag: ONBOARDING_TASK_TAG, agencyId, onboardingId: agencyId, createdById: row.createdById ?? null,
            sourceType: ONBOARDING_PLAN_SOURCE, sourceId: agencyId,
          },
        });
      } catch (e) {
        // two writes racing: the unique pair settles it, and the loser has nothing more to do
        if (await this.prisma.task.findUnique({ where: key }).catch(() => null)) return null;
        throw e;
      }
      await this.planOpened({ employeeId: seller, agencyId, agencyName: agency.name, taskId: made.id });
      return 'created';
    }
    const t = task!;
    const same = t.title === data.title && t.description === data.description && t.assignedToId === data.assignedToId
      && JSON.stringify(t.checklist ?? []) === JSON.stringify(data.checklist)
      && JSON.stringify(t.assigneeIds ?? []) === JSON.stringify(data.assigneeIds);
    if (same) return null;
    await this.prisma.task.update({ where: { id: t.id }, data: { ...data, checklist: data.checklist as never } });
    // a new seller is told, as the first one was
    if (t.assignedToId !== seller) await this.planOpened({ employeeId: seller, agencyId, agencyName: agency.name, taskId: t.id });
    return 'updated';
  }

  private async planOpened(e: PlanTaskOpened) {
    for (const l of this.planListeners) await l(e).catch((err) => this.logger.warn(`onboarding plan task (${e.agencyId}) not told: ${(err as Error).message}`));
  }

  /**
   * Once a day, before the 09:00 reminder: every open onboarding's plan task made or brought up to date
   * (the agency's own fields are edited on the agency record, not here, and older onboardings have no
   * task yet), and those of finished ones closed. Changes tasks only - it sends nothing but the "you
   * have a new onboarding" of a task it creates, which follows the Task Assigned switch.
   */
  @Cron('45 8 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async syncPlanTasksCron() {
    const r = await this.syncPlanTasks();
    this.logger.log(`onboarding plan tasks: ${r.created} created, ${r.updated} updated, ${r.closed} closed of ${r.looked}`);
  }

  async syncPlanTasks() {
    const [rows, tasks] = await Promise.all([
      this.prisma.agencyOnboardingPhase.findMany({ select: { agencyId: true, employeeId: true, completedAt: true } }),
      this.prisma.task.findMany({ where: { sourceType: ONBOARDING_PLAN_SOURCE }, select: { sourceId: true, status: true } }),
    ]);
    const taskOf = new Map(tasks.map((t) => [t.sourceId, t]));
    const out = { looked: 0, created: 0, updated: 0, closed: 0 };
    for (const r of rows) {
      if (planStep(r, taskOf.get(r.agencyId) ?? null) === 'none') continue;
      out.looked++;
      const did = await this.syncPlanTask(r.agencyId).catch((e) => {
        this.logger.warn(`onboarding plan task (${r.agencyId}): ${(e as Error).message}`);
        return null;
      });
      if (did) out[did]++;
    }
    return out;
  }

  /**
   * The plan task belongs to the onboarding (task-link/linked-task.service.ts): it is closed by
   * completing the onboarding, not from the task page, and the task page links back to it.
   */
  private planTaskHandler() {
    return {
      beforeTaskStatus: async (task: { sourceId?: string | null }, next: string) => {
        if (!isClosing(next)) return null;
        const row = task.sourceId ? await this.prisma.agencyOnboardingPhase.findUnique({ where: { agencyId: task.sourceId }, select: { completedAt: true } }) : null;
        if (row && !row.completedAt) {
          throw new ForbiddenException('This task closes by itself when the onboarding is completed. Finish the outstanding items on the Onboarding page.');
        }
        return null;
      },
      describe: async (task: { sourceId?: string | null }) => {
        const agencyId = task.sourceId;
        if (!agencyId) return null;
        const [row, agency] = await Promise.all([
          this.prisma.agencyOnboardingPhase.findUnique({ where: { agencyId }, select: { completedAt: true } }),
          this.prisma.agency.findUnique({ where: { id: agencyId }, select: { name: true } }),
        ]);
        if (!row || !agency) return null;
        return {
          type: ONBOARDING_PLAN_SOURCE, id: agencyId, label: 'Onboarding', title: agency.name,
          status: row.completedAt ? 'completed' : 'in_progress', path: `/onboarding?agency=${agencyId}`, canDecide: false,
          hint: row.completedAt ? null : 'Closes by itself when the onboarding is completed',
        };
      },
    };
  }

  /** After a change on the page: the plan task follows, then the page gets the onboarding back. */
  private async refreshed(actor: OnboardingActor, agencyId: string) {
    await this.syncPlanTask(agencyId).catch((e) => this.logger.warn(`onboarding plan task (${agencyId}): ${(e as Error).message}`));
    return this.detail(actor, agencyId);
  }

  async start(actor: OnboardingActor, agencyId: string, employeeId?: string) {
    assertCan(actor, 'reassign', 'start an onboarding');
    const row = await this.ensureRow(agencyId, actor);
    if (employeeId) await this.assignSeller(actor, agencyId, employeeId);
    return { id: row.id, agencyId };
  }

  async assignSeller(actor: OnboardingActor, agencyId: string, employeeId: string | null) {
    assertCan(actor, 'reassign', 'assign the account manager');
    const row = await this.ensureRow(agencyId, actor);
    const before = row.employeeId
      ? (await this.prisma.employee.findUnique({ where: { id: row.employeeId }, select: { name: true } }))?.name ?? null
      : null;
    let after: string | null = null;
    if (employeeId) {
      const emp = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { name: true } });
      if (!emp) throw new NotFoundException('Employee not found');
      after = emp.name;
    }
    await this.prisma.agencyOnboardingPhase.update({ where: { agencyId }, data: { employeeId } });
    // เปลี่ยนผู้ดูแลไม่รีเซ็ตตัวนับ Waiting Agency — บันทึกไว้ใน log อย่างเดียว
    await this.logEvent(actor, agencyId, 'assigned', 'Assigned Seller', before, after);
    // The onboarding changed hands, so its open tasks go with it (and are raised now, if this is
    // the first seller it has had).
    await this.syncAutoTasks(agencyId);
    return this.detail(actor, agencyId);
  }

  /**
   * Who else took part (FR13).
   *
   * One onboarding with three participants, never three onboardings - see
   * onboarding-participants.rules.ts for why that distinction is worth writing down. The primary
   * seller is STRIPPED from the list rather than rejected: a picker that offers every employee
   * will include them sooner or later, and failing the save over it would help nobody.
   *
   * Replaces the whole list, so removing somebody is the same operation as adding somebody.
   */
  async setParticipants(actor: OnboardingActor, agencyId: string, rows: ParticipantRow[] | undefined) {
    assertCan(actor, 'reassign', 'change who took part');
    const row = await this.ensureRow(agencyId, actor);
    const clean = normaliseParticipants(rows, row.employeeId);
    const tooMany = participantCountError(clean);
    if (tooMany) throw new BadRequestException(tooMany);

    if (clean.length) {
      const found = await this.prisma.employee.findMany({
        where: { id: { in: clean.map((c) => c.employeeId) } }, select: { id: true },
      });
      if (found.length !== clean.length) throw new BadRequestException('One of those employees no longer exists');
    }

    const before = await this.prisma.agencyOnboardingParticipant.count({ where: { phaseId: row.id } }).catch(() => 0);
    await this.prisma.$transaction([
      this.prisma.agencyOnboardingParticipant.deleteMany({ where: { phaseId: row.id } }),
      ...clean.map((c) => this.prisma.agencyOnboardingParticipant.create({
        data: { phaseId: row.id, employeeId: c.employeeId, role: c.role, addedById: actor.userId },
      })),
    ]);
    await this.logEvent(actor, agencyId, 'assigned', 'Participants', String(before), String(clean.length));
    return this.refreshed(actor, agencyId);
  }

  /**
   * ติ๊ก/ปลดติ๊ก checklist — หนึ่งในสองเหตุการณ์ที่รีเซ็ตตัวนับ Waiting Agency
   * Only a topic in use can be ticked: a retired one is off the page, and its old tick stays as it was.
   */
  async toggleChecklist(actor: OnboardingActor, agencyId: string, key: string, done: boolean) {
    const item = (await this.checklistTopics()).find((i) => i.key === key);
    if (!item) throw new BadRequestException('Unknown checklist item');
    assertCan(actor, capForPhase(item.phase), `change Phase ${item.phase} items`);

    const row = await this.ensureRow(agencyId, actor);
    if (row.completedAt) throw new BadRequestException('This onboarding is completed and can no longer be edited');

    const checklist = this.checklistOf(row);
    checklist[key] = done ? { done: true, at: new Date().toISOString(), by: actor.userId } : { done: false };
    await this.prisma.agencyOnboardingPhase.update({
      where: { agencyId }, data: { checklist: checklist as unknown as Prisma.InputJsonValue },
    });
    await this.logChecklistEvent(actor, agencyId, item.label, done);
    return this.refreshed(actor, agencyId);
  }

  /** บันทึกฟอร์มของเฟส — ไม่รีเซ็ตตัวนับ (แก้ข้อความในฟอร์มไม่นับว่าคืบหน้า) */
  async savePhaseData(actor: OnboardingActor, agencyId: string, phase: number, patch: Record<string, unknown>) {
    if (!ONBOARDING_PHASES.some((p) => p.no === phase)) throw new BadRequestException('Unknown phase');
    assertCan(actor, capForPhase(phase), `edit Phase ${phase}`);
    const row = await this.ensureRow(agencyId, actor);
    if (row.completedAt) throw new BadRequestException('This onboarding is completed and can no longer be edited');

    const data = ((row.data ?? {}) as Record<string, Record<string, unknown>>) || {};
    const key = `phase${phase}`;
    data[key] = { ...(data[key] ?? {}), ...patch };
    await this.prisma.agencyOnboardingPhase.update({
      where: { agencyId }, data: { data: data as unknown as Prisma.InputJsonValue },
    });
    return this.detail(actor, agencyId);
  }

  /** อัปโหลดเอกสาร — หนึ่งในสองเหตุการณ์ที่รีเซ็ตตัวนับ Waiting Agency */
  async recordUpload(
    actor: OnboardingActor, agencyId: string, docKey: string,
    file: { path: string; name: string },
  ) {
    if (!DOC_KEYS.has(docKey)) throw new BadRequestException('Unknown document');
    assertCan(actor, 'uploadDocument', 'upload onboarding documents');
    await this.ensureRow(agencyId, actor);

    const before = await this.prisma.agencyOnboardingDocument.findUnique({
      where: { agencyId_docKey: { agencyId, docKey } },
    });
    const data = {
      status: 'under_review', filePath: file.path, fileName: file.name,
      uploadedById: actor.userId, uploadedAt: new Date(),
      // อัปใหม่ล้างผลการยืนยันเดิม — ของเก่ายังอยู่ครบใน audit log
      verifiedById: null, verifiedAt: null, verifyNote: null,
    };
    await this.prisma.agencyOnboardingDocument.upsert({
      where: { agencyId_docKey: { agencyId, docKey } },
      create: { agencyId, docKey, ...data },
      update: data,
    });
    const label = ONBOARDING_DOCS.find((d) => d.key === docKey)?.label ?? docKey;
    await this.logEvent(actor, agencyId, 'uploaded', `Document · ${label}`, before?.status ?? 'Missing', 'Under Review');
    return this.refreshed(actor, agencyId);
  }

  /**
   * ยืนยัน/ปฏิเสธเอกสาร — คนอัปโหลดกับคนกด Verified ต้องคนละคน
   * Seller อัปได้ แต่ยืนยันเองไม่ได้
   */
  async verifyDocument(
    actor: OnboardingActor, agencyId: string, docKey: string,
    body: { status: 'verified' | 'rejected'; note?: string },
  ) {
    if (!DOC_KEYS.has(docKey)) throw new BadRequestException('Unknown document');
    if (body.status !== 'verified' && body.status !== 'rejected') {
      throw new BadRequestException('status must be verified or rejected');
    }
    assertCan(actor, 'verifyDocument', 'verify onboarding documents');

    const doc = await this.prisma.agencyOnboardingDocument.findUnique({
      where: { agencyId_docKey: { agencyId, docKey } },
    });
    if (!doc?.filePath) throw new BadRequestException('Upload the document before verifying it');
    if (doc.uploadedById && doc.uploadedById === actor.userId) {
      throw new ForbiddenException('The person who uploaded a document cannot verify it — ask a second reviewer');
    }

    await this.prisma.agencyOnboardingDocument.update({
      where: { agencyId_docKey: { agencyId, docKey } },
      data: {
        status: body.status, verifiedById: actor.userId, verifiedAt: new Date(),
        verifyNote: str(body.note),
      },
    });
    const label = ONBOARDING_DOCS.find((d) => d.key === docKey)?.label ?? docKey;
    await this.logEvent(
      actor, agencyId, body.status === 'verified' ? 'verified' : 'rejected',
      `Document · ${label}`, doc.status,
      body.status === 'verified' ? 'Verified' : `Rejected${str(body.note) ? ` — ${str(body.note)}` : ''}`,
    );
    return this.refreshed(actor, agencyId);
  }

  /** ข้อมูลบัญชีธนาคาร — แก้ได้เฉพาะ System Admin */
  async saveBank(
    actor: OnboardingActor, agencyId: string,
    body: { accountType?: string; bankName?: string; accountName?: string; accountNumber?: string },
  ) {
    assertCan(actor, 'editBank', 'edit bank information');
    if (body.accountType && !(BANK_ACCOUNT_TYPES as readonly string[]).includes(body.accountType)) {
      throw new BadRequestException('accountType must be company or owner_personal');
    }
    await this.ensureRow(agencyId, actor);
    const before = await this.prisma.agencyOnboardingBank.findUnique({ where: { agencyId } });
    const data = {
      accountType: body.accountType !== undefined ? str(body.accountType) : before?.accountType ?? null,
      bankName: body.bankName !== undefined ? str(body.bankName) : before?.bankName ?? null,
      accountName: body.accountName !== undefined ? str(body.accountName) : before?.accountName ?? null,
      accountNumber: body.accountNumber !== undefined ? str(body.accountNumber) : before?.accountNumber ?? null,
      updatedById: actor.userId,
      // แก้ข้อมูลแล้วผลการยืนยันเดิมใช้ไม่ได้ ต้องยืนยันใหม่
      verifiedById: null, verifiedAt: null,
    };
    await this.prisma.agencyOnboardingBank.upsert({
      where: { agencyId }, create: { agencyId, ...data }, update: data,
    });
    // ไม่บันทึกเลขบัญชีเต็มลง log — เก็บเฉพาะว่ามีการเปลี่ยน
    if (before?.accountType !== data.accountType) {
      await this.logEvent(actor, agencyId, 'changed', 'Bank Account Type', before?.accountType ?? null, data.accountType);
    }
    if (before?.accountNumber !== data.accountNumber) {
      await this.logEvent(actor, agencyId, 'changed', 'Bank Account Number',
        maskAccount(before?.accountNumber ?? null), maskAccount(data.accountNumber));
    }
    return this.refreshed(actor, agencyId);
  }

  /** Agency Support ยืนยันบัญชีได้ แต่แก้เลขบัญชีไม่ได้ */
  async verifyBank(actor: OnboardingActor, agencyId: string) {
    assertCan(actor, 'verifyBank', 'verify bank information');
    const bank = await this.prisma.agencyOnboardingBank.findUnique({ where: { agencyId } });
    if (!bank?.accountNumber) throw new BadRequestException('Bank information is not complete yet');
    if (bank.updatedById && bank.updatedById === actor.userId) {
      throw new ForbiddenException('The person who entered the bank details cannot verify them');
    }
    await this.prisma.agencyOnboardingBank.update({
      where: { agencyId }, data: { verifiedById: actor.userId, verifiedAt: new Date() },
    });
    await this.logEvent(actor, agencyId, 'verified', 'Bank Information', 'Under Review', 'Verified');
    return this.refreshed(actor, agencyId);
  }

  async saveAgreement(
    actor: OnboardingActor, agencyId: string,
    body: { stage?: AgreementStage; file?: { path: string; name: string } },
  ) {
    assertCan(actor, 'editAgreement', 'change the agreement');
    if (body.stage && !(AGREEMENT_STAGES as readonly string[]).includes(body.stage)) {
      throw new BadRequestException('Unknown agreement stage');
    }
    await this.ensureRow(agencyId, actor);
    const before = await this.prisma.agencyOnboardingAgreement.findUnique({ where: { agencyId } });

    const data: Prisma.AgencyOnboardingAgreementUncheckedCreateInput = { agencyId };
    if (body.stage) data.stage = body.stage;
    if (body.file) {
      data.filePath = body.file.path;
      data.fileName = body.file.name;
      data.uploadedById = actor.userId;
      data.uploadedAt = new Date();
    }
    const { agencyId: _omit, ...update } = data;
    await this.prisma.agencyOnboardingAgreement.upsert({
      where: { agencyId }, create: data, update,
    });

    if (body.file) {
      await this.logEvent(actor, agencyId, 'uploaded', 'Signed Agency Agreement',
        before?.fileName ?? null, body.file.name);
    }
    if (body.stage && body.stage !== before?.stage) {
      await this.logEvent(actor, agencyId, 'changed', 'Agreement Status',
        stageLabel(before?.stage), stageLabel(body.stage));
    }
    return this.refreshed(actor, agencyId);
  }

  async verifyAgreement(actor: OnboardingActor, agencyId: string) {
    assertCan(actor, 'verifyAgreement', 'verify the agreement');
    const ag = await this.prisma.agencyOnboardingAgreement.findUnique({ where: { agencyId } });
    if (!ag?.filePath) throw new BadRequestException('Upload the signed agreement before verifying it');
    if (ag.uploadedById && ag.uploadedById === actor.userId) {
      throw new ForbiddenException('The person who uploaded the agreement cannot verify it');
    }
    await this.prisma.agencyOnboardingAgreement.update({
      where: { agencyId }, data: { stage: 'signed', verifiedById: actor.userId, verifiedAt: new Date() },
    });
    await this.logEvent(actor, agencyId, 'verified', 'Agreement', stageLabel(ag.stage), 'Signed · Verified');
    return this.refreshed(actor, agencyId);
  }

  async addActivity(
    actor: OnboardingActor, agencyId: string,
    body: { type: string; notes?: string; customerName?: string; value?: number; nextFollowUp?: string },
  ) {
    assertCan(actor, 'editActivity', 'add agency activities');
    if (!str(body.type)) throw new BadRequestException('Activity type is required');
    await this.ensureRow(agencyId, actor);
    await this.prisma.agencyOnboardingActivity.create({
      data: {
        agencyId, type: String(body.type), notes: str(body.notes), customerName: str(body.customerName),
        value: body.value === undefined || body.value === null ? null : new Prisma.Decimal(body.value),
        nextFollowUp: body.nextFollowUp ? new Date(body.nextFollowUp) : null,
        createdById: actor.userId,
      },
    });
    return this.activities(agencyId);
  }

  async activities(agencyId: string) {
    const rows = await this.prisma.agencyOnboardingActivity.findMany({
      where: { agencyId }, orderBy: { createdAt: 'desc' }, take: 100,
    });
    const ids = rows.map((r) => r.createdById).filter(Boolean) as string[];
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
    const uMap = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      ...r,
      value: r.value === null ? null : Number(r.value),
      createdByName: r.createdById ? uMap.get(r.createdById) ?? '' : '',
    }));
  }

  /**
   * ปิดงาน — ระบบคำนวณความพร้อมเอง ผู้ใช้กดปิดเองไม่ได้ถ้ารายการบังคับยังไม่ครบ
   * ตรวจฝั่ง server ด้วย ไม่ใช่แค่ disable ปุ่มในหน้าเว็บ
   */
  async complete(actor: OnboardingActor, agencyId: string) {
    assertCan(actor, 'complete', 'complete an onboarding');
    const row = await this.prisma.agencyOnboardingPhase.findUnique({ where: { agencyId } });
    if (!row) throw new NotFoundException('Onboarding has not started');
    if (row.completedAt) throw new BadRequestException('This onboarding is already completed');

    const agency = await this.loadAgency(agencyId);
    const { docs, bank } = await this.loadParts(agencyId);
    const summary = this.summaryOf(agency, docs, bank, this.checklistOf(row), await this.checklistTopics());
    if (summary.outstanding.length) {
      throw new BadRequestException(
        `${summary.outstanding.length} mandatory item(s) still outstanding: ` +
        summary.outstanding.slice(0, 5).map((i) => i.label).join(', ') +
        (summary.outstanding.length > 5 ? '…' : ''),
      );
    }

    await this.prisma.agencyOnboardingPhase.update({
      where: { agencyId }, data: { completedAt: new Date(), completedById: actor.userId },
    });
    // onboarding เสร็จ → agency เป็น ACTIVE (เหมือน flow เดิม)
    await this.prisma.agency
      .update({ where: { id: agencyId }, data: { status: 'active', pipelineStage: 'active' } })
      .catch(() => {});
    await this.logEvent(actor, agencyId, 'completed', 'Onboarding', 'In Progress', 'Completed');
    return this.refreshed(actor, agencyId);
  }

  /** path ของไฟล์เอกสาร — ใช้ตอนดาวน์โหลด (กันเดา path) */
  async filePathOf(agencyId: string, docKey: string): Promise<{ path: string; name: string }> {
    if (docKey === 'signed_agreement') {
      const ag = await this.prisma.agencyOnboardingAgreement.findUnique({ where: { agencyId } });
      if (!ag?.filePath) throw new NotFoundException('File not found');
      return { path: ag.filePath, name: ag.fileName ?? 'agreement' };
    }
    const doc = await this.prisma.agencyOnboardingDocument.findUnique({
      where: { agencyId_docKey: { agencyId, docKey } },
    });
    if (!doc?.filePath) throw new NotFoundException('File not found');
    return { path: doc.filePath, name: doc.fileName ?? docKey };
  }
}

// ── helpers ────────────────────────────────────────────────────
/** เฟสไหนใช้สิทธิ์อะไร — ตรงกับตารางสิทธิ์ 13 พื้นที่ */
function capForPhase(phase: number) {
  switch (phase) {
    case 1: return 'editProfile' as const;
    case 2: return 'editCommunication' as const;
    case 3: return 'editVenio' as const;
    case 4: return 'editMarketing' as const;
    case 5: return 'editAgreement' as const;
    case 6: return 'editMaterials' as const;
    default: return 'editActivity' as const;
  }
}

function stageLabel(stage?: string | null): string {
  const map: Record<string, string> = {
    not_started: 'Not Started', sent_support: 'Sent to Agency Support',
    preparing: 'Preparing Agreement', waiting_signature: 'Waiting Signature', signed: 'Signed',
  };
  return stage ? map[stage] ?? stage : 'Not Started';
}

/** เลขบัญชีเป็นข้อมูลการเงิน — โชว์/บันทึกเฉพาะ 4 ตัวท้าย */
function maskAccount(v: string | null): string | null {
  if (!v) return null;
  const digits = v.replace(/\D/g, '');
  return digits.length <= 4 ? '••••' : `••••${digits.slice(-4)}`;
}
