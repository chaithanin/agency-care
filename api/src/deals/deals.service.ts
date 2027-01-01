import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { followUpTaskMoment, followUpTaskWhen } from './follow-up-task-when.rules';
import { NOT_LEGACY, boardFloor, parsePipeline, pipelineWhere, type Pipeline } from './pipeline.rules';
import { NEW_LEADS_CAP, hiddenColumn, newLeadsHiddenBy, unavailableColumn, type NewLeadsColumn } from './new-leads.rules';
import { readNewLeads } from './new-leads';
import { importPileIds } from '../online-sale/contact-kind';
import { dateCondition, needsActivity, needsLeadsCreated, parseDateOption } from './board-dates.rules';
import { dealRowTerms, dealSearchSql, dealSearchWords } from './deal-search.rules';
import { lastActivities, workedBetween } from './last-activity';
import { byLastActivity } from './last-activity.rules';
import { cardFollowUp, planOpen, type FollowUpSource } from './card-follow-up.rules';
import { dueAtOf } from '../seller-follow-up/seller-follow-up.rules';
import { leadSourceOf } from './lead-source.rules';
import { respondIoHidden } from '../common/feature-flags';
import { JOURNEY_VISIT_SELECT, loadJourneys } from './deal-journey';
import { parseJourneyManual } from './journey.rules';
import { photoUrls } from '../home/feed.rules';
import { loadSellerReports } from './seller-report';
import {
  MERGED_STAGE, RS_TO_STAGE, bucketForStage, isSubStatus, needsSubStatus, normaliseStageFilter,
  reportStatusForStage, subStatusForReportStatus, type ReportBucket,
} from '../common/report-status-stage';
import { reportCellList } from './report-cell.rules';
import {
  QUOTA_CATEGORIES, SoldDealInput, agentMismatch, clearAgencyWhenDirect, conversionError,
  missingForSoldDeal, unitBlockedBy,
} from './sold-deal.rules';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationService } from '../notification/notification.service';
import { CommissionService } from '../commission/commission.service';
import { CommissionSettingsService } from '../commission/commission-settings.service';
import { TagService } from '../tag/tag.service';
import { missingAgencyProfile } from '../agency/agency-profile.util';
import { BUDGET_BANDS, isBudgetBand } from '../common/budget-bands';
import { sumMoney } from '../common/money';
import { loadDealActivity } from './deal-activity';
import { LAST_REPORT_BASIS, pickLastReport } from './last-report';
import { matchesMissingFilter, missingDealFields } from './deal-completeness';
import { graceDays } from './deal-completeness';
import { openDealWhere, openStageKeys, summariseIncomplete, waveDate } from './incomplete-deals';
import { budgetAdvice, summariseBudgets } from './budget-backfill';
import {
  addedPicks, normaliseUnitIds, pickState, pickableUnitWhere, refusedPicks, unitCountFor,
} from './unit-link.rules';
import { UnitHoldService } from './unit-hold.service';
import { TaskService } from '../task/task.service';
import type { CreateTaskDto } from '../task/dto/task.dto';
import {
  MANGO_MATCH_BASIS, MANGO_ONLY_BASIS, reconcile, windowOf,
} from '../integrations/mango-re/deal-match.rules';
import { mangoConnected } from '../integrations/mango-re/mango-re.client';
import { LIST_CAP, applyCap, cappedTake } from '../common/capped-list';
import { contractValueOf, dealTypeOf, splitContractValues, splitValues } from './deal-kind';
import { businessDayStart, businessInstants, dayRangeFilter } from '../common/day-range';
import {
  CandidateIndex, SellerLink, buildCandidateIndex, resolveSeller,
} from './seller-link.rules';
import { seenBy } from '../task/task-private.rules';
import { CustomerSightService, NOT_YOUR_CUSTOMER, agencySightWhere, leadInSight, leadSightWhere } from '../common/customer-sight';
import { WorkVisibilityService, workVisibility } from '../common/work-visibility';
import { can } from '../common/role-access';
import { assertDealInSight, assertMayAttach, dealSightWhere } from './deal-sight';
import { bookingPageSightWhere } from '../booking/booking-list.rules';
import { followUpOwner, nextFollowUpProblem, sameMinute } from '../task/task-due.rules';
import { startPlans } from './online-follow-up.plans';
import { visitPlaceOf } from '../office-visit/visit-place.rules';

// Google Apps Script Web App ของ CTN Booking (อ่าน/เขียน Google Sheet) — public URL, ตั้ง env override ได้
const CTN_BOOKING_URL_DEFAULT = 'https://script.google.com/macros/s/AKfycbwkAp7rFodvPxKoQrmU6FREcxfMKU2x2hg0a_65Cr1_4IlVir86j5D1w7tpL7rQ0q6vww/exec';

/** The board's filters, as its query string names them; the calendar takes the same. */
export interface BoardFilters {
  owner?: string; saleId?: string; closerId?: string; agencyId?: string; project?: string;
  q?: string; label?: string; labels?: string; nextAction?: string;
  probability?: string; stages?: string; dateField?: string; dateFrom?: string; dateTo?: string;
  missing?: string;
  /** sales | online | all (default) - see pipeline.rules.ts */
  pipeline?: string;
}

/**
 * Deals = Booking ที่ขยายให้ครอบคลุมต้นน้ำ (Open → … → Completed)
 * ใช้ `Booking.status` เป็น stage ตัวเดียว ไม่มีฟิลด์ stage ซ้ำ → ไม่ต้อง sync
 */
@Injectable()
export class DealsService {
  private readonly logger = new Logger(DealsService.name);

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private realtime: RealtimeGateway,
    private notify: NotificationService,
    private commission: CommissionService,
    // optional only for bare unit tests; always present in the app
    @Optional() private rates?: CommissionSettingsService,
    // The shared tag vocabulary: canonicalises the labels a deal is saved with, and resolves a
    // search term to tag names. Optional for the same reason as `rates`.
    @Optional() private tags?: TagService,
    // Raising a task from the deal dialog. Optional for the same reason as `rates`: dozens of bare
    // unit tests build this service with a handful of fakes, and `createTask` is the only method
    // that needs it.
    @Optional() private taskSvc?: TaskService,
    // The unit hold. Global in the app; optional so the bare unit tests need not supply it - see
    // `unitHolds()`, which builds one from the same database handle when it is absent.
    @Optional() private unitHold?: UnitHoldService,
    // Who sees which customer (common/customer-sight.ts). Global in the app; optional so the bare
    // unit tests need not supply it - see `sight`, which builds one from the same database handle.
    @Optional() private sightService?: CustomerSightService,
  ) {}

  private unitHolds(): UnitHoldService {
    return this.unitHold ?? new UnitHoldService(this.prisma, this.realtime);
  }

  private get sight(): CustomerSightService {
    return (this.sightService ??= new CustomerSightService(this.prisma, new WorkVisibilityService(this.prisma)));
  }

  /**
   * Sees every deal: manager, admin, super_admin (owner, 2026-12-10). The closer ROLE used to be on
   * this list, which opened every deal and customer in the company to every closer; a closer now
   * reads the deals in their sight like anybody else (`dealsInSight`). What a closer may CHANGE on
   * a deal they can see is kept - see `writesLikeManager`.
   */
  private isManager(user: RequestUser) {
    return workVisibility(user) === 'company';
  }

  /**
   * The closer's write rights, kept (owner, 2026-12-10: keep the closer's right to write what they
   * could write, on the deals they can see): restore a closed deal, convert to a Sold Deal, change
   * the deal's seller or agency. Every caller first checks that the deal is in their sight.
   */
  private writesLikeManager(user: RequestUser) {
    return this.isManager(user) || can(user, ['closer']);
  }

  /** The deals this person may see, as a `where` for an `AND`; `null` for a manager. */
  private async dealsInSight(user: RequestUser): Promise<Record<string, unknown> | null> {
    return dealSightWhere(this.prisma, await this.sight.sightFor(user));
  }

  // ── Multiple-assignee support ──────────────────────────────────────────
  // A lead can be assigned to several Sales/Closers (CustomerLead.ownerIds/closerIds,
  // which hold Employee ids). A deal is linked to a lead (leadId), so it must be
  // visible to EVERY assignee, not just the deal's single saleId/closerId.
  private async myAssignedLeadIds(userId: string): Promise<string[]> {
    const emp = await this.prisma.employee.findFirst({ where: { userId }, select: { id: true } }).catch(() => null);
    // Match on BOTH the employee id and the user id — ownerIds/closerIds store Employee ids,
    // but this stays correct even if any assignment stored a User id by mistake.
    const ids = emp ? [emp.id, userId] : [userId];
    const leads = await this.prisma.customerLead.findMany({
      where: { OR: [{ ownerIds: { hasSome: ids } }, { closerIds: { hasSome: ids } }] },
      select: { id: true },
    }).catch(() => []);
    return leads.map((l) => l.id);
  }

  /**
   * OR-clause for the "Owner" filter (managers filtering the board by a person).
   * ownerId is a User id. Matches deals where they are the sale/closer, OR any lead where
   * they are an assigned owner/closer (so a lead assigned to several people shows under each).
   */
  private async ownerOr(ownerId: string): Promise<any[]> {
    const or: any[] = [{ saleId: ownerId }, { closerId: ownerId }];
    const leadIds = await this.myAssignedLeadIds(ownerId);
    if (leadIds.length) or.push({ leadId: { in: leadIds } });
    return or;
  }

  /**
   * Lead ids where the user is a SALES assignee — CustomerLead.ownerIds only (NOT closerIds).
   * ownerIds hold Employee ids; also match the User id defensively (mirrors myAssignedLeadIds).
   */
  private async salesLeadIds(userId: string): Promise<string[]> {
    const emp = await this.prisma.employee.findFirst({ where: { userId }, select: { id: true } }).catch(() => null);
    const ids = emp ? [emp.id, userId] : [userId];
    const leads = await this.prisma.customerLead.findMany({
      where: { ownerIds: { hasSome: ids } },
      select: { id: true },
    }).catch(() => [] as { id: string }[]);
    return leads.map((l) => l.id);
  }

  /**
   * OR-clause for the Lead Status Quantitative Report "Salesperson" filter (Item 3):
   * the deal's primary Sales (Booking.saleId) OR a co-salesperson via the linked lead's ownerIds.
   * Being a Closer only (Booking.closerId / lead.closerIds) MUST NOT match. Kept separate from
   * ownerOr() (sale-OR-closer), which the board/other views still use.
   */
  private async salespersonOr(userId: string): Promise<any[]> {
    const or: any[] = [{ saleId: userId }];
    const leadIds = await this.salesLeadIds(userId);
    if (leadIds.length) or.push({ leadId: { in: leadIds } });
    return or;
  }

  /** Lead ids where the user is a CLOSER assignee — CustomerLead.closerIds only (Employee ids + User id). */
  private async closerLeadIds(userId: string): Promise<string[]> {
    const emp = await this.prisma.employee.findFirst({ where: { userId }, select: { id: true } }).catch(() => null);
    const ids = emp ? [emp.id, userId] : [userId];
    const leads = await this.prisma.customerLead.findMany({
      where: { closerIds: { hasSome: ids } },
      select: { id: true },
    }).catch(() => [] as { id: string }[]);
    return leads.map((l) => l.id);
  }

  /**
   * OR-clause for the Lead Status Quantitative Report "Closer" filter: the deal's primary Closer
   * (Booking.closerId) OR a co-closer via the linked lead's closerIds. Independent of the Salesperson
   * filter (salespersonOr), so the two compose as AND when both are selected.
   */
  private async closerOr(userId: string): Promise<any[]> {
    const or: any[] = [{ closerId: userId }];
    const leadIds = await this.closerLeadIds(userId);
    if (leadIds.length) or.push({ leadId: { in: leadIds } });
    return or;
  }

  /**
   * Deny (403) unless the deal is in this person's sight (deals/deal-sight.ts): a manager; the deal's
   * sale, closer or creator; anyone whose customer it is (seller or closer on the linked customer,
   * or on another deal of theirs); the leader set on the team of any of those. Reading and working
   * a deal take the same rule - a co-sale who may open it may also save it.
   */
  private async assertDealAccess(user: RequestUser, d: { saleId: string | null; closerId: string | null; createdById: string | null; leadId: string | null }) {
    if (this.isManager(user)) return;
    // the deal names them: no sight read needed
    if (d.saleId === user.id || d.closerId === user.id || d.createdById === user.id) return;
    await assertDealInSight(this.prisma, await this.sight.sightFor(user), d);
  }

  // ── Stages (ปรับเองได้) ────────────────────────────────────────────────
  listStages() {
    return this.prisma.dealStage.findMany({ orderBy: { sortOrder: 'asc' } });
  }

  async createStage(userId: string, dto: { key?: string; label: string; color?: string; sortOrder?: number; isWon?: boolean; isLost?: boolean }) {
    if (!dto.label?.trim()) throw new BadRequestException('Stage name is required');
    const key = (dto.key || dto.label).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!key) throw new BadRequestException('Invalid stage name');
    const exists = await this.prisma.dealStage.findUnique({ where: { key } });
    if (exists) throw new BadRequestException(`Stage "${key}" already exists`);
    const last = await this.prisma.dealStage.findFirst({ orderBy: { sortOrder: 'desc' }, select: { sortOrder: true } });
    const created = await this.prisma.dealStage.create({
      data: {
        key, label: dto.label.trim(), color: dto.color || '#64748B',
        sortOrder: dto.sortOrder ?? (last?.sortOrder ?? 0) + 10,
        isWon: !!dto.isWon, isLost: !!dto.isLost,
      },
    });
    void this.audit.log(userId, 'create', 'deal_stage', created.id, { after: { key, label: created.label } });
    return created;
  }

  async updateStage(userId: string, id: string, dto: any) {
    const before = await this.prisma.dealStage.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Stage not found');
    const data: any = {};
    for (const k of ['label', 'color', 'sortOrder', 'isWon', 'isLost', 'isActive'] as const) {
      if (dto[k] !== undefined) data[k] = dto[k];
    }
    const updated = await this.prisma.dealStage.update({ where: { id }, data });
    void this.audit.log(userId, 'update', 'deal_stage', id, { before: { label: before.label }, after: data });
    return updated;
  }

  async removeStage(userId: string, id: string) {
    const stage = await this.prisma.dealStage.findUnique({ where: { id } });
    if (!stage) throw new NotFoundException('Stage not found');
    // มีดีลค้างอยู่ → ห้ามลบ ไม่งั้นดีลจะหลุดจากบอร์ด
    const used = await this.prisma.booking.count({ where: { status: stage.key, deletedAt: null } });
    if (used > 0) throw new BadRequestException(`Cannot delete — ${used} deal(s) in this stage; move them out first`);
    await this.prisma.dealStage.delete({ where: { id } });
    void this.audit.log(userId, 'delete', 'deal_stage', id, { before: { key: stage.key, label: stage.label } });
    return { ok: true };
  }

  // ── รายงานกิจกรรมดีล (funnel + win rate + pipeline ถ่วงน้ำหนัก + per-owner) ──
  /**
   * Deal Activity Report — ตารางต่อ "คนขาย × closer" ตามฟอร์มที่ตกลงกัน
   * คอลัมน์: No. of Customer / Holding(reserve+booking) / Reservation / Open /
   *          1st-2nd-3rd Follow Up (นับจำนวนครั้งที่ติดตาม/คุยในดีล) / Missed(not_meet_closer+cancelled)
   */
  /**
   * The Lead Status Quantitative Report.
   *
   * B2 (owner, 2026-12-09, 64.jpg: "add date range and keyword search", "clicking a number opens the
   * list"): `q` is the board's own search (searchTerms), and `row` + `col` ask for the deals behind one
   * number - `row` is a row's `key` ('' = every row, the Total line), `col` a column key or
   * `customers`. The list is cut from the same deals the counts come from, so it always adds up.
   */
  async report(user: RequestUser, f: {
    period?: string; owner?: string; closer?: string; dateField?: string; dateFrom?: string; dateTo?: string; pipeline?: string;
    q?: string; row?: string; col?: string;
    /** `seller`: one row per seller instead of per Sales x Closer team (owner, 2026-12-15, #32 Pipelines). */
    by?: string;
  }) {
    const where: any = { deletedAt: null };
    const and: any[] = [];
    // the deals in this person's sight (deals/deal-sight.ts); nothing for a manager
    const inSight = await this.dealsInSight(user);
    if (inSight) and.push(inSight);
    // Salesperson filter (Item 3): primary Sales OR co-sales (lead.ownerIds) — closer-only never matches.
    // owner/closer may be a comma-separated list (multi-select) → match ANY of the selected people.
    const ownerIds = (f.owner ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (ownerIds.length) {
      const ors = (await Promise.all(ownerIds.map((id) => this.salespersonOr(id)))).flat();
      if (ors.length) and.push({ OR: ors });
    }
    // Closer filter (independent): primary closer OR co-closer (lead.closerIds). Both filters push
    // separate OR-clauses into `and`, so Salesperson + Closer (+ date) compose as AND.
    const closerIds = (f.closer ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (closerIds.length) {
      const ors = (await Promise.all(closerIds.map((id) => this.closerOr(id)))).flat();
      if (ors.length) and.push({ OR: ors });
    }
    if (and.length) where.AND = and;

    // Date range — the SAME function as the board (board-dates.rules.ts), so the report counts the
    // deals the board beside it shows for the same "Show deals by".
    await this.applyDateFilter(where, f);

    // แสดงเฉพาะดีลที่ใช้งานจริง — ดีลที่ import (legacy) อยู่ที่หน้า /venio
    (where.AND = where.AND ?? []).push(NOT_LEGACY);
    // the board's search, word for word (customer, phone, project, agency, seller, deal no., tags)
    if (f.q?.trim()) where.AND.push(...(await this.searchTerms(f.q)));
    // The board it sits under, when it is one of the two (owner, 2026-11-30): the Online Pipeline's
    // report counted the Sales board's deals too. Its start date is that board's own (boardFloor).
    const reportPipeline = parsePipeline(f.pipeline);
    const baseFloor = await this.startDateWhere();
    const reportFloor = boardFloor(baseFloor, reportPipeline, baseFloor ? await this.startDateFilter() : undefined);
    if (reportFloor) (where.AND = where.AND ?? []).push(reportFloor);
    if (reportPipeline !== 'all') {
      const onlineLeadIds = (await this.prisma.customerLead.findMany({ where: { leadType: 'online' }, select: { id: true } })).map((l) => l.id);
      where.AND.push(pipelineWhere(reportPipeline, onlineLeadIds)!);
    }
    const reportRead = applyCap(
      await this.prisma.booking.findMany({ where, take: cappedTake(LIST_CAP.dealReport) }),
      LIST_CAP.dealReport,
    );
    const allDeals = reportRead.rows;
    // Count only deals shown as CARDS on the Kanban board — i.e. deals in an ACTIVE stage. The board
    // renders one column per active DealStage and pushes deals in a DISABLED stage into an "orphans"
    // warning (not a card); its headline total still includes them. Counting orphans here would make
    // the report total exceed the board's visible card count and leave stage columns that don't
    // reconcile. Matching the board's active stages keeps: report total === sum(stage columns) ===
    // board cards. (bucketForStage is also required so every counted deal maps to a report column.)
    const activeStageKeys = new Set(
      (await this.prisma.dealStage.findMany({ where: { isActive: true }, select: { key: true } })).map((s) => s.key),
    );
    const deals = allDeals.filter((d) => activeStageKeys.has(d.status) && bucketForStage(d.status, d.subStatus) !== null);

    const leadIds = [...new Set(deals.map((d) => d.leadId).filter(Boolean))] as string[];

    // Full Sales/Closer team per lead — ownerIds/closerIds (Employee ids) are the source of truth
    // for multi-assignee, so a co-salesperson is represented (Issue #3).
    const teamByLead = new Map<string, { ownerIds: string[]; closerIds: string[] }>();
    if (leadIds.length) {
      const leadRows = await this.prisma.customerLead.findMany({
        where: { id: { in: leadIds } },
        select: { id: true, ownerIds: true, closerIds: true },
      }).catch(() => [] as { id: string; ownerIds: string[]; closerIds: string[] }[]);
      for (const l of leadRows) teamByLead.set(l.id, { ownerIds: l.ownerIds ?? [], closerIds: l.closerIds ?? [] });
    }

    // team ids are Employee ids (lead.ownerIds/closerIds); the primary saleId/closerId fallback are User ids.
    const empIds = [...new Set([...teamByLead.values()].flatMap((t) => [...t.ownerIds, ...t.closerIds]))];
    const userIds = [...new Set(deals.flatMap((d) => [d.saleId, d.closerId]).filter(Boolean))] as string[];
    const [emps, users] = await Promise.all([
      empIds.length ? this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true, userId: true } }) : [],
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
    ]);
    // Canonical identity so the SAME person groups into ONE row whether a deal references them by
    // Employee id (lead.ownerIds/closerIds) or by User id (deal.saleId/closerId). Canonical = the
    // linked User id when the employee has an account, else the Employee id.
    const empToCanon = new Map(emps.map((e) => [e.id, e.userId ?? e.id]));
    const nameByCanon = new Map<string, string>();
    for (const e of emps) nameByCanon.set(e.userId ?? e.id, e.name);
    for (const u of users) if (!nameByCanon.has(u.id)) nameByCanon.set(u.id, u.name);
    const canon = (id: string) => empToCanon.get(id) ?? id; // Employee id -> User id; a User id stays as-is
    const nameOf = (id: string) => nameByCanon.get(id) ?? '—';

    // หนึ่งแถวต่อทีม (Sales team × Closer team) — ดีลหนึ่งเข้าได้แค่แถวเดียว (ไม่นับซ้ำ)
    interface Row {
      key: string;
      saleId: string | null; salesName: string; closerId: string | null; closerName: string;
      customerKeys: Set<string>; holding: number; reservation: number; open: number;
      followUp1: number; followUp2: number; followUp3: number; followUp4: number; missed: number;
      closedDeals: number; cancelled: number;
      /** The deals behind the numbers, with the column each is counted in. */
      cells: { deal: (typeof deals)[number]; col: ReportBucket }[];
    }
    const rows = new Map<string, Row>();
    const bySeller = f.by === 'seller';
    for (const d of deals) {
      const team = d.leadId ? teamByLead.get(d.leadId) : undefined;
      // Canonicalize every member so ownerIds (Employee ids) and the saleId fallback (User id) collapse
      // to one identity — a person referenced both ways no longer splits into two rows. De-dup within a team.
      // Sales/Closer team = the UNION of the lead's owner/closer lists AND the deal's own primary
      // saleId/closerId — same definition the report's Salesperson/Closer filter matches on. Preferring
      // ownerIds alone dropped a deal whose primary saleId differs from the lead owner, so a deal matched
      // by saleId=X could land in a row that didn't contain X. Canonicalize so employee-id/user-id
      // references to the same person collapse into one identity.
      const salesTeam = [...new Set([...(team?.ownerIds ?? []), ...(d.saleId ? [d.saleId] : [])].map(canon))];
      const closerTeam = [...new Set([...(team?.closerIds ?? []), ...(d.closerId ? [d.closerId] : [])].map(canon))];
      // By seller, a deal is still counted once: in the row of its own seller, else of the customer's first
      // seller, so the rows still add up to the total ('-' = nobody; '' is the Total line's key).
      const seller = bySeller ? (d.saleId ? canon(d.saleId) : salesTeam[0] ?? null) : null;
      const key = bySeller ? seller ?? '-' : `${[...salesTeam].sort().join(',')}|${[...closerTeam].sort().join(',')}`;
      let r = rows.get(key);
      if (!r) {
        r = {
          key,
          saleId: bySeller ? seller : salesTeam[0] ?? null,
          salesName: bySeller ? (seller ? nameOf(seller) : 'Unassigned') : salesTeam.length ? salesTeam.map(nameOf).join(' · ') : 'Unassigned',
          closerId: bySeller ? null : closerTeam[0] ?? null,
          closerName: !bySeller && closerTeam.length ? closerTeam.map(nameOf).join(' · ') : '—',
          customerKeys: new Set(), holding: 0, reservation: 0, open: 0,
          followUp1: 0, followUp2: 0, followUp3: 0, followUp4: 0, missed: 0, closedDeals: 0, cancelled: 0,
          cells: [],
        };
        rows.set(key, r);
      }
      r.customerKeys.add(d.leadId || d.customerName || d.id);
      // Classify by the deal's CURRENT stage (same source as the Kanban) — one deal = one bucket.
      // Never uses stale reportStatus. Unmapped/inactive stages fall in no bucket (still counted as a customer).
      // Holding and Reservation stay two columns after the merge — the sub status decides which.
      const col = bucketForStage(d.status, d.subStatus);
      if (col) { r[col]++; r.cells.push({ deal: d, col }); }
    }

    const salesRows = [...rows.values()]
      .map((r) => ({
        key: r.key,
        saleId: r.saleId, salesName: r.salesName, closerId: r.closerId, closerName: r.closerName,
        customers: r.customerKeys.size, holding: r.holding, reservation: r.reservation, open: r.open,
        followUp1: r.followUp1, followUp2: r.followUp2, followUp3: r.followUp3, followUp4: r.followUp4, missed: r.missed,
        closedDeals: r.closedDeals, cancelled: r.cancelled,
      }))
      .sort((a, b) => b.customers - a.customers || a.salesName.localeCompare(b.salesName));

    // Totals are keyed access (order-independent); kept in the final report column order for consistency.
    const COLS = ['customers', 'open', 'followUp1', 'followUp2', 'followUp3', 'holding', 'followUp4', 'reservation', 'missed', 'closedDeals', 'cancelled'] as const;
    const totals = Object.fromEntries(
      COLS.map((c) => [c, salesRows.reduce((n, r) => n + (r[c] as number), 0)]),
    ) as Record<(typeof COLS)[number], number>;

    // the deals behind one number, when asked (row '' = the Total line)
    const list = f.col !== undefined
      ? reportCellList([...rows.values()], f.row ?? '', f.col)
      : undefined;

    return { salesRows, totals, dealCount: deals.length, truncated: reportRead.truncated, cap: LIST_CAP.dealReport, ...(list ? { list } : {}) };
  }

  /**
   * ส่ง deal นี้เข้า CTN Booking system (Google Sheet ผ่าน Apps Script Web App)
   * map ฟิลด์ให้ตรงคอลัมน์ที่ CTN Booking อ่าน
   */
  async sendToBookingSystem(user: RequestUser, id: string) {
    const d = await this.prisma.booking.findUnique({ where: { id } });
    if (!d || d.deletedAt) throw new NotFoundException('Deal not found');
    await this.assertDealAccess(user, d);
    const [sale, agency] = await Promise.all([
      d.saleId ? this.prisma.user.findUnique({ where: { id: d.saleId }, select: { name: true } }).catch(() => null) : null,
      d.agencyId ? this.prisma.agency.findUnique({ where: { id: d.agencyId }, select: { name: true } }).catch(() => null) : null,
    ]);
    // คีย์ตรงกับหัวคอลัมน์จริงของ Google Sheet (ดูจาก doGet): BookingID/Project/Room/Type/Customer/...
    const row: Record<string, unknown> = {
      BookingID: d.bookingNo,
      Project: d.projectName ?? '',
      Room: d.unit ?? '',
      Type: d.roomType ?? '',
      Status: 'Booked',
      Note: d.dealName ?? d.note ?? '',
      Customer: d.customerName ?? '',
      Mobile: d.customerPhone ?? '',
      Sale: sale?.name ?? '',
      Agency: agency?.name ?? d.agentName ?? '',
      Payment: d.paymentMethod ?? '',
      // เผื่อ doPost อ่านคีย์แบบอื่น
      'Booking ID': d.bookingNo, booking_id: d.bookingNo, customer: d.customerName ?? '', mobile: d.customerPhone ?? '',
    };
    const url = process.env.CTN_BOOKING_SCRIPT_URL || CTN_BOOKING_URL_DEFAULT;
    let ok = false; let status = 0; let responseText = '';
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(row) });
      ok = res.ok; status = res.status;
      responseText = (await res.text().catch(() => '')).slice(0, 300);
    } catch (e: any) {
      throw new BadRequestException(`Could not reach CTN Booking system: ${String(e?.message ?? e).slice(0, 150)}`);
    }
    if (ok) {
      await this.prisma.booking.update({ where: { id }, data: { bookingSyncedAt: new Date() } }).catch(() => {});
      this.realtime.emitChange('deals', { id });
    }
    void this.audit.log(user.id, 'update', 'deal', id, { action: 'send_to_booking', bookingNo: d.bookingNo, ok, status });
    return { ok, status, response: responseText, bookingNo: d.bookingNo };
  }

  /**
   * One search word, as the OR-clause a deal has to satisfy.
   *
   * Every word in the box must match something (`AND` of these), and each word may match any of
   * these places — which is the only definition of "search a deal" in the app, used by both the
   * board and Closed Deals so the two cannot drift apart and leave somebody finding a deal on one
   * screen and not the other.
   *
   * Two of these are not columns on `bookings`:
   *
   * · A TAG. The records store tag names, so the word is resolved against the vocabulary first and
   *   matched with `hasSome` on the matching names; the GIN index on `labels` keeps that cheap.
   * · The customer's EMAIL. `bookings` has no email column — it is on the linked CustomerLead, and
   *   Booking holds only the scalar `leadId` with no relation to filter through, so the matching
   *   leads are looked up first. The nationality filter in `closedDeals` does the same.
   *
   * · Everything else that is not on the deal row (owner, 2026-12-08, 65.jpg: "harry" found
   *   nothing): the customer's CURRENT name - the card shows it, and the copy on the deal is never
   *   renamed - their first and last name, phone and mobile by digits, the projects asked about, the
   *   agency and the seller. One query per word in deal-search.rules.ts, answered as deal ids.
   *
   * All of it lands in the `WHERE`, so a match on page nine is found; a filter applied in the
   * browser would only ever cover the page already loaded.
   */
  private async searchTerms(q: string): Promise<{ OR: Record<string, unknown>[] }[]> {
    const terms = dealSearchWords(q);
    return Promise.all(terms.map(async (t) => {
      const [tagHits, leadIds, dealIds] = await Promise.all([
        this.tags ? this.tags.searchLabels(t, 'deal').catch(() => [] as string[]) : Promise.resolve([] as string[]),
        this.leadIdsByEmail(t),
        this.dealIdsElsewhere(t),
      ]);
      return {
        OR: [
          ...dealRowTerms(t),
          ...(tagHits.length ? [{ labels: { hasSome: tagHits } }] : []),
          ...(leadIds.length ? [{ leadId: { in: leadIds } }] : []),
          ...(dealIds.length ? [{ id: { in: dealIds } }] : []),
        ] as Record<string, unknown>[],
      };
    }));
  }

  /**
   * Deals one search word finds on their customer, agency or people (deal-search.rules.ts). A failed
   * lookup finds nothing rather than failing the board: the deal's own columns are still searched.
   */
  private async dealIdsElsewhere(word: string): Promise<string[]> {
    const query = dealSearchSql(word);
    if (!query) return [];
    try {
      const rows = await this.prisma.$queryRawUnsafe<{ id: string }[]>(query.sql, ...query.params);
      return (rows ?? []).map((r) => r.id);
    } catch (e) {
      this.logger.warn(`Deal search: the lookup beyond the deal row failed - ${(e as Error).message}`);
      return [];
    }
  }

  /**
   * Lead ids whose email contains this word — the deal's own table has no email column.
   *
   * Only for a word of three characters or more. A one- or two-letter word matches most addresses
   * in the table, and every other field is searched for it anyway, so the lookup would cost a scan
   * to add nothing. There is deliberately no row cap: a cap would silently drop email matches past
   * it, and `customer_leads` is small enough here that completeness is the better trade. If that
   * table ever grows to the millions this wants a trigram index on `email` instead.
   */
  private async leadIdsByEmail(term: string): Promise<string[]> {
    if (term.length < 3) return [];
    const rows = await this.prisma.customerLead
      .findMany({ where: { email: { contains: term, mode: 'insensitive' } }, select: { id: true } })
      .catch(() => [] as { id: string }[]);
    return rows.map((r) => r.id);
  }

  // ── ตัวเลือกฟิลเตอร์ (เฉพาะที่มีจริงบนบอร์ด) ──────────────────────────────
  async meta(user: RequestUser) {
    const where: any = { deletedAt: null };
    const inSight = await this.dealsInSight(user);
    if (inSight) where.AND = [inSight];
    const deals = await this.prisma.booking.findMany({
      where,
      select: { saleId: true, closerId: true, agencyId: true, projectName: true, interestedProjects: true, labels: true },
      take: 2000,
    });

    const userIds = [...new Set(deals.flatMap((d) => [d.saleId, d.closerId]).filter(Boolean))] as string[];
    const agencyIds = [...new Set(deals.map((d) => d.agencyId).filter(Boolean))] as string[];
    const projects = new Set<string>();
    const labels = new Set<string>();
    for (const d of deals) {
      if (d.projectName) projects.add(d.projectName);
      for (const p of d.interestedProjects ?? []) projects.add(p);
      for (const l of d.labels ?? []) labels.add(l);
    }
    const [users, agencies, tags] = await Promise.all([
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, role: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      this.tags ? this.tags.list({ scope: 'deal' }).catch(() => []) : Promise.resolve([]),
    ]);
    return {
      owners: users.sort((a, b) => a.name.localeCompare(b.name)),
      agencies: agencies.sort((a, b) => a.name.localeCompare(b.name)),
      projects: [...projects].sort(),
      // `labels` stays what it has always been — the names actually on the board — so existing
      // callers keep working. `tags` is the vocabulary: what may be offered, and in which colour.
      labels: [...labels].sort(),
      tags: tags.map((t) => ({ label: t.label, color: t.color })),
    };
  }

  // ── Created new dealจากบอร์ด ────────────────────────────────────────────────
  private async genBookingNo() {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    const prefix = `BK-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
    const count = await this.prisma.booking.count({ where: { bookingNo: { startsWith: prefix } } });
    return `${prefix}-${p(count + 1)}`;
  }


  /**
   * แปลง Lead → Deal (กฎข้อ 1 — mandatory)
   * ไม่คัดลอกข้อมูลทั้งหมด: อ้างอิงด้วย leadId + snapshot เฉพาะที่ต้องเก็บประวัติ
   * (ลูกค้า/ชื่อ/เบอร์/agency/เจ้าของ) ที่เหลือดึงจาก Lead แบบ real-time ตอนเปิดดีล
   */

  // ── เฟส 2: จับคู่ Lead ↔ Deal อัตโนมัติ (ให้คนกดยืนยัน) ──────────────────
  private digits(v?: string | null) { return (v ?? '').replace(/\D/g, ''); }

  /**
   * หา Lead ที่น่าจะเป็นลูกค้าของดีลนี้ — จับจากเบอร์ (ตรงเป๊ะ) หรือชื่อ (คล้าย)
   * ไม่ผูกให้เอง คืนรายการให้คนเลือกยืนยัน
   */
  async leadSuggestions(user: RequestUser, dealId: string) {
    const d = await this.prisma.booking.findUnique({ where: { id: dealId } });
    if (!d || d.deletedAt) throw new NotFoundException('Deal not found');
    await this.assertDealAccess(user, d);
    if (d.leadId) return { alreadyLinked: true, suggestions: [] };

    const phone = this.digits(d.customerPhone);
    const name = (d.customerName ?? '').trim();
    if (!phone && name.length < 2) return { alreadyLinked: false, suggestions: [] };

    // ดึงผู้สมัครแบบกว้าง ๆ แล้วให้คะแนนในโค้ด (เบอร์เก็บหลายรูปแบบ เทียบ digit-only ใน DB ตรง ๆ ไม่ได้)
    // Only customers in this person's sight are suggested (owner, 2026-12-10): a suggestion shows a
    // name and a phone, and linking one would hand them the customer.
    const inSight = leadSightWhere(await this.sight.sightFor(user));
    const cands = await this.prisma.customerLead.findMany({
      where: {
        dataScope: { not: 'legacy' },
        ...(inSight ? { AND: [inSight] } : {}),
        OR: [
          name.length >= 2 ? { name: { contains: name.split(/\s+/)[0], mode: 'insensitive' } } : {},
          d.agencyId ? { agencyId: d.agencyId } : {},
        ].filter((x) => Object.keys(x).length) as never,
      },
      select: { id: true, name: true, phone: true, primaryType: true, status: true, agencyId: true, agencyName: true },
      take: 200,
    });

    const scored = cands.map((c) => {
      const reasons: string[] = [];
      let score = 0;
      const cPhone = this.digits(c.phone);
      if (phone && cPhone && (cPhone === phone || cPhone.endsWith(phone.slice(-9)) || phone.endsWith(cPhone.slice(-9)))) {
        score += 60; reasons.push('Phone matches');
      }
      const cn = (c.name ?? '').trim().toLowerCase();
      const dn = name.toLowerCase();
      if (cn && dn) {
        if (cn === dn) { score += 40; reasons.push('Same name'); }
        else if (cn.includes(dn) || dn.includes(cn)) { score += 25; reasons.push('Similar name'); }
      }
      if (d.agencyId && c.agencyId === d.agencyId) { score += 10; reasons.push('Same agency'); }
      return { ...c, score, reasons };
    }).filter((c) => c.score >= 25)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);

    return { alreadyLinked: false, suggestions: scored };
  }

  /** กิจกรรมของ Lead (CustomerRecord) → รูปแบบ timeline เดียวกับดีล */
  private async leadActivity(leadId: string) {
    const recs = await this.prisma.customerRecord.findMany({
      where: { customerLeadId: leadId },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }).catch(() => [] as any[]);
    const KIND_LABEL: Record<string, string> = {
      contact: 'Contact', task: 'Task', conversation: 'Conversation', event: 'Appointment',
      quotation: 'Quotation', file: 'Document', note: 'Note', case: 'Case',
    };
    return recs.map((r) => {
      const data: any = r.data ?? {};
      const summary = data.note || data.title || data.subject || data.detail || data.message
        || data.name || r.status || '';
      return {
        id: 'lr-' + r.id,
        source: 'lead' as const,
        kind: r.kind,
        label: KIND_LABEL[r.kind] ?? r.kind,
        at: r.createdAt,
        status: r.status ?? null,
        summary: String(summary).slice(0, 200),
      };
    });
  }

  /** record ของ lead แยกกลุ่มให้ deal เอาไปโชว์เป็น panel (Tasks/Notes/Documents/Appointments) */
  private async leadRecordsGrouped(leadId: string) {
    const recs = await this.prisma.customerRecord.findMany({
      where: { customerLeadId: leadId }, orderBy: { createdAt: 'desc' }, take: 300,
    }).catch(() => [] as any[]);
    const uids = [...new Set(recs.flatMap((r) => [r.createdById, r.editedById]).filter(Boolean))] as string[];
    const users = uids.length ? await this.prisma.user.findMany({ where: { id: { in: uids } }, select: { id: true, name: true } }) : [];
    const uName = new Map(users.map((u) => [u.id, u.name]));
    const pick = (kinds: string[]) => recs.filter((r) => kinds.includes(r.kind)).map((r) => {
      const d: any = r.data ?? {};
      return {
        id: r.id, kind: r.kind, status: r.status ?? null,
        dueDate: r.dueDate ?? null, createdAt: r.createdAt,
        title: d.title || d.subject || d.name || null,
        text: d.note || d.detail || d.message || d.text || null,
        url: d.url || d.fileUrl || d.link || null,
        channel: d.channel || d.type || null,
        imported: d.imported === true,
        createdById: r.createdById ?? null,
        createdByName: r.createdById ? uName.get(r.createdById) ?? null : null,
        editedById: r.editedById ?? null,
        editedByName: r.editedById ? uName.get(r.editedById) ?? null : null,
        editedAt: r.editedAt ?? null,
      };
    });
    return {
      tasks: pick(['task']),
      notes: pick(['note', 'contact']),
      documents: pick(['file', 'quotation', 'contract']),
      appointments: pick(['event']),
      conversations: pick(['conversation']),
    };
  }

  async convertLeadToDeal(user: RequestUser, leadId: string, dto: Record<string, unknown> = {}) {
    const lead = await this.prisma.customerLead.findUnique({ where: { id: leadId } });
    if (!lead) throw new NotFoundException('Lead not found');
    // Only a customer in their sight (owner, 2026-12-10): a deal on any lead id would put that
    // customer in their sight. Asked before the open-deal check, which names the existing deal.
    if (!leadInSight(await this.sight.sightFor(user), lead)) throw new ForbiddenException(NOT_YOUR_CUSTOMER);

    // 1 Lead = 1 Active Deal — มีดีลที่ยังเปิดอยู่แล้วไม่สร้างซ้ำ (เว้นแต่สั่ง force)
    if (!dto.force) {
      const openStages = await this.prisma.dealStage.findMany({
        where: { isWon: false, isLost: false }, select: { key: true },
      });
      const existing = await this.prisma.booking.findFirst({
        where: { leadId, deletedAt: null, status: { in: openStages.map((s) => s.key) } },
        select: { id: true, bookingNo: true },
      });
      if (existing) {
        throw new BadRequestException({
          message: `This lead already has an open deal (${existing.bookingNo ?? existing.id}).`,
          code: 'LEAD_HAS_OPEN_DEAL',
          dealId: existing.id,
        });
      }
    }

    // owner: Lead Owner → Deal Owner (เปลี่ยนได้ภายหลัง)
    const ownerId = (lead.ownerIds && lead.ownerIds[0]) || null;
    const ownerUser = ownerId
      ? await this.prisma.employee.findUnique({ where: { id: ownerId }, select: { userId: true } }).catch(() => null)
      : null;

    const repeat = dto.isRepeat === true || dto.isRepeat === 'true';
    const repeatProjects = Array.isArray(dto.interestedProjects) && dto.interestedProjects.length
      ? (dto.interestedProjects as unknown[]).map(String)
      : (Array.isArray((lead as any).interestedProjects) ? (lead as any).interestedProjects : []);
    const created = await this.create(user, {
      dealName: (dto.dealName as string) || null, // blank by default — Sales enters a unique deal name
      customerName: lead.name,
      // the mobile when there is no phone, as Lead Registration's own deals do (customer-lead.service.ts)
      customerPhone: lead.phone || lead.mobile || undefined,
      agencyId: lead.agencyId ?? undefined,
      projectName: (dto.projectName as string) ?? repeatProjects[0],
      interestedProjects: repeatProjects,
      leadId: lead.id, // ── การอ้างอิง (reference) ──
      saleId: (dto.saleId as string) || ownerUser?.userId || undefined,
      closerId: (dto.closerId as string) || undefined,
      // Customer Repeat: this cycle's source/quota/note live on the DEAL (never overwrite the lead's original)
      customerSource: (dto.customerSource as string) || undefined,
      quotaCategory: (dto.quotaCategory as string) || undefined,
      isRepeat: repeat,
      sellingPrice: dto.sellingPrice ?? (lead as any).dealValue ?? undefined,
      stage: (dto.stage as string) || 'open',
    }, {
      // the customer was checked above, and the agency is the customer's
      attachChecked: true,
      // ONE row for the deal being made, saying it came from the customer: a second 'create' row
      // here showed every converted deal twice in the Activity history (owner, 2026-12-08, 55.jpg).
      audit: { after: { fromLead: lead.id, leadName: lead.name, repeat }, remark: repeat ? 'Customer Repeat — new cycle' : 'Converted from lead' },
    });

    // General Note (this cycle) → append to the shared per-lead note thread, don't overwrite anything
    const note = typeof dto.note === 'string' ? dto.note.trim() : '';
    if (note) {
      await this.prisma.customerRecord.create({
        data: { customerLeadId: lead.id, kind: 'conversation', data: { note }, createdById: user.id, updatedAt: new Date() },
      }).catch(() => {});
    }

    // Lead status: a fresh lead advances to prospect; never downgrade an existing customer on a repeat.
    if (lead.primaryType === 'lead') {
      await this.prisma.customerLead.update({ where: { id: lead.id }, data: { primaryType: 'prospect' } }).catch(() => {});
    }

    return { dealId: created.id, bookingNo: created.bookingNo };
  }

  /**
   * `_system` in `dto` is the in-process flag Lead Registration sets (customer-lead.service.ts); the
   * controller strips it from a request, so only the server can claim it. `attachChecked`: the
   * caller has already checked the customer and agency against the sight (convertLeadToDeal).
   * `audit`: what the caller knows about where the deal came from, written on its one 'create' row.
   */
  async create(
    user: RequestUser, dto: Record<string, unknown>,
    opts: { attachChecked?: boolean; audit?: { after?: Record<string, unknown>; remark?: string } } = {},
  ) {
    const audit = opts.audit;
    // A deal puts its customer and agency in the creator's sight, so a non-manager may create one
    // only for a customer and an agency already in theirs (owner, 2026-12-10; deal-sight.ts).
    if (!dto._system && !opts.attachChecked) {
      const str0 = (v: unknown) => (v == null ? null : String(v).trim() || null);
      await assertMayAttach(this.prisma, await this.sight.sightFor(user), { leadId: str0(dto.leadId), agencyId: str0(dto.agencyId) });
    }
    // #5 — ต้องมีข้อมูล agency ครบก่อนสร้าง Booking (กติกาเดียวกับ Plan/Call/LINE/Visit)
    // _system: auto lead→deal linkage from Lead Registration must NOT be blocked by the agency gate
    if (dto.agencyId && !dto._system && process.env.AGENCY_PROFILE_REQUIRED !== 'off') {
      const ag = await this.prisma.agency.findUnique({ where: { id: String(dto.agencyId) } });
      const missing = ag ? missingAgencyProfile(ag as never) : [];
      if (missing.length) {
        throw new BadRequestException({
          message: `Please complete Agency Information before creating activities — missing: ${missing.join(', ')}`,
          code: 'AGENCY_PROFILE_INCOMPLETE', agencyId: dto.agencyId, missing,
        });
      }
    }
    const num = (v: unknown) => (v === '' || v == null ? null : Number(v));
    const str = (v: unknown) => (v == null ? null : String(v).trim() || null);
    const stageKey = str(dto.stage) || 'open';
    const stage = await this.prisma.dealStage.findUnique({ where: { key: stageKey } });
    if (!stage) throw new BadRequestException(`Unknown stage "${stageKey}"`);

    // Commission PR 2: the agency's rate is filled in (contract rate, or the Company/Freelance default);
    // a rate typed on the form wins. Legacy imports never come through here, so they are not filled.
    const typedPct = num(dto.commissionPct);
    const prefill = (await this.rates?.prefillForAgency(str(dto.agencyId)).catch(() => null)) ?? null;

    const bookingNo = await this.genBookingNo();
    const created = await this.prisma.booking.create({
      data: {
        bookingNo,
        commissionPct: typedPct ?? prefill?.ratePct ?? null,
        commissionPctPrefill: prefill?.ratePct ?? null,
        commissionPctPrefillSource: prefill?.source ?? null,
        status: stageKey,
        stageChangedAt: new Date(),
        reportStatus: str(dto.reportStatus),
        dealName: str(dto.dealName),
        customerName: str(dto.customerName),
        customerPhone: str(dto.customerPhone),
        agencyId: str(dto.agencyId),
        projectName: str(dto.projectName),
        leadId: str(dto.leadId),
        saleId: str(dto.saleId) || user.id, // ไม่ระบุ → ผู้สร้างเป็นเซลส์
        closerId: str(dto.closerId),
        agencyStaffId: str(dto.agencyStaffId),
        agentName: str(dto.agentName),
        sellingPrice: num(dto.sellingPrice),
        discount: num(dto.discount),
        // A2 — anything not explicitly 'rental' is a sale, which is what every existing row is
        dealType: dealTypeOf({ dealType: str(dto.dealType) }),
        rentMonthly: num(dto.rentMonthly),
        rentMonths: dto.rentMonths == null || dto.rentMonths === '' ? null : Math.max(1, Math.floor(Number(dto.rentMonths) || 0)) || null,
        unitCount: dto.unitCount == null ? 1 : Math.max(1, Number(dto.unitCount) || 1),
        // per-deal customer source / interest / quota + repeat marker (Customer Repeat)
        customerSource: str(dto.customerSource),
        isRepeat: dto.isRepeat === true || dto.isRepeat === 'true',
        interestedProjects: Array.isArray(dto.interestedProjects) ? dto.interestedProjects.map(String) : undefined,
        quotaCategory: str(dto.quotaCategory),
        note: str(dto.note),
        createdById: user.id,
      },
    });
    void this.audit.log(user.id, 'create', 'deal', created.id, {
      after: { stage: stageKey, customerName: created.customerName, bookingNo, ...(audit?.after ?? {}) },
      remark: audit?.remark ?? 'Created new deal',
    });
    this.realtime.emitChange('deals', { id: created.id });
    // An online deal made with its seller starts the 3-day follow-up. Lead Registration's own deal
    // names whoever registered the lead when nobody is assigned; that is not a seller's plan.
    if (created.saleId && created.leadId && !created.agencyId) {
      await this.startOnlinePlans(user, [created.id], { sellerMustOwnCustomer: !!dto._system })
        .catch((e) => this.logger.warn(`online follow-up plan of ${created.id} failed: ${(e as Error).message}`));
    }
    return created;
  }

  /**
   * resolve ชื่อพนักงาน → User (2026-10-16).
   *
   * This was a map of first-name → the FIRST user holding that first name, so two people called
   * Anna meant one of them silently took the other's imported sales, and any name that matched
   * nobody was dropped with no record. The rule now lives in `seller-link.rules.ts`: an
   * administrator's mapping first, then an exact full name, then a UNIQUE first name — and two
   * candidates for one name is reported, never guessed.
   */
  private async sellerResolver() {
    const [users, links] = await Promise.all([
      this.prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true } }),
      this.prisma.sellerNameLink.findMany().catch(() => []),
    ]);
    return {
      index: buildCandidateIndex(users),
      links: new Map(links.map((l) => [l.key, { key: l.key, userId: l.userId, ignored: l.ignored }])),
    };
  }

  private resolveSellerId(r: { index: CandidateIndex; links: Map<string, SellerLink> }, name?: string | null): string | null {
    return resolveSeller(name, r.index, r.links).userId;
  }

  // ── Imported deals from Venio (จาก VenioDeal ที่ sync ไว้แล้ว → Booking) ──────────
  // เทียบ stage Venio → stage เรา; กันซ้ำด้วย venioDealNo (idempotent, re-run ได้)
  private mapVenioStage(raw: string | null, keys: Set<string>): string {
    const s = (raw ?? '').toLowerCase();
    const pick = (k: string, fb = 'open') => (keys.has(k) ? k : fb);
    if (s.includes('won')) return pick('completed');
    if (s.includes('cancel') || s.includes('missed') || s.includes('lost') || s.includes('reject')) return pick('cancelled');
    if (s.includes('register')) return pick('register_only');
    if (s.includes('quot')) return pick('sent_quotation');
    if (s.includes('not meet')) return pick('not_meet_closer');
    if (s.includes('meet')) return pick('meet_closer');
    if (s.includes('follow') || s.includes('holding')) return pick('first_follow_up');
    if (s.includes('reserv')) return pick(MERGED_STAGE);
    if (s.includes('book')) return pick('booking');
    if (s.includes('deposit')) return pick('deposit');
    if (s.includes('contract')) return pick('contract');
    if (s.includes('transfer')) return pick('transfer');
    return 'open';
  }

  async importFromVenio(user: RequestUser, opts: { scope?: string }) {
    const activeOnly = opts.scope === 'active';
    const stageRows = await this.prisma.dealStage.findMany({ select: { key: true } });
    const keys = new Set(stageRows.map((s) => s.key));

    const venioDeals = await this.prisma.venioDeal.findMany({ take: 5000 });
    if (!venioDeals.length) {
      throw new BadRequestException('No Venio data yet — sync from the Venio menu first (import-deals)');
    }
    const resolver = await this.sellerResolver(); // seller = พนักงานเรา → saleId (ผ่าน link ของแอดมิน)

    // ดีลที่เคย import แล้ว (กันซ้ำ)
    const existing = await this.prisma.booking.findMany({
      where: { venioDealNo: { in: venioDeals.map((v) => v.dealNo) } },
      select: { id: true, venioDealNo: true, status: true, deletedAt: true },
    });
    const byNo = new Map(existing.map((b) => [b.venioDealNo!, b]));

    const toCreate: any[] = [];
    // Existing deals this import wrote a stage onto. A re-import is one of the ten places a
    // deal's stage changes; the unit hold is brought into step once the loop is done.
    const restaged: string[] = [];
    let updated = 0, skipped = 0, unlinked = 0;
    const now = new Date();
    const batch = await this.prisma.importBatch.create({
      data: { entity: 'booking', source: 'venio_import', importedByUserId: user.id, totalCount: venioDeals.length },
    }).catch(() => null);
    // ข้อมูล import = legacy, ไม่นับใน report, เห็นเฉพาะผู้ import
    const legacyTag = {
      dataSource: 'venio_import', dataScope: 'legacy', reportEligible: false,
      importedByUserId: user.id, importBatchId: batch?.id ?? null, importedAt: now,
    };

    for (const v of venioDeals) {
      const status = this.mapVenioStage(v.stage, keys);
      // ข้ามดีลปิดถ้าเลือกเฉพาะ active
      const stageMeta = null; // (won/lost เช็คจาก mapped key)
      void stageMeta;
      if (activeOnly && (status === 'completed' || status === 'cancelled')) { skipped++; continue; }
      if (!v.agencyId) unlinked++;

      const prev = byNo.get(v.dealNo);
      if (prev) {
        if (prev.deletedAt) { skipped++; continue; } // ดีลที่ถูกลบ อย่าปลุกคืน
        // re-import: Venio เป็นแหล่งจริง → อัปเดต value/probability/stage/agency/sale; คงฟิลด์ที่แก้ในระบบ
        await this.prisma.booking.update({
          where: { id: prev.id },
          data: {
            dealName: v.name, customerName: v.name, sellingPrice: v.value, probability: v.probability,
            agencyId: v.agencyId ?? undefined, saleId: this.resolveSellerId(resolver, v.seller),
            // The name as Venio sent it, so an admin can map it later without a re-import
            importedSellerName: v.seller ?? null,
            agentName: null, // ล้างชื่อพนักงานที่เคยตั้งผิดใน agentName (สงวนไว้ให้เอเจนต์ค่าคอม)
            status, stageChangedAt: prev.status !== status ? now : undefined,
          },
        });
        if (prev.status !== status) restaged.push(prev.id);
        updated++;
      } else {
        toCreate.push({
          bookingNo: `VEN-${v.dealNo}`, venioDealNo: v.dealNo, source: 'venio',
          status, stageChangedAt: now,
          dealName: v.name, customerName: v.name, sellingPrice: v.value, probability: v.probability,
          agencyId: v.agencyId, saleId: this.resolveSellerId(resolver, v.seller),
          importedSellerName: v.seller ?? null,
          note: `Imported from Venio — stage: ${v.stage ?? '-'}, seller: ${v.seller ?? '-'}`,
          createdById: user.id,
          ...legacyTag,
        });
      }
    }

    if (toCreate.length) {
      await this.prisma.booking.createMany({ data: toCreate, skipDuplicates: true });
    }
    await this.unitHolds().syncMany(restaged, 'Venio import');
    if (batch) await this.prisma.importBatch.update({ where: { id: batch.id }, data: { createdCount: toCreate.length, updatedCount: updated, skippedCount: skipped } }).catch(() => {});
    void this.audit.log(user.id, 'create', 'deal', undefined, {
      remark: `Imported deals from Venio (${opts.scope ?? 'all'})`,
      after: { created: toCreate.length, updated, skipped, unlinked },
    });
    this.realtime.emitChange('deals', {});
    return { totalVenio: venioDeals.length, created: toCreate.length, updated, skipped, unlinked };
  }

  // ── นำเข้าดีลจากไฟล์ DealSummary (Venio export) — ข้อมูลละเอียด resolve ครบ ──
  async importRows(user: RequestUser, rows: any[]) {
    if (!Array.isArray(rows) || !rows.length) throw new BadRequestException('No data to import');

    const stageRows = await this.prisma.dealStage.findMany({ select: { key: true } });
    const keys = new Set(stageRows.map((s) => s.key));

    // ดัชนี resolve: agency by code, user by first-token ของชื่อ
    const codes = [...new Set(rows.map((r) => (r.agencyCode ?? '').trim()).filter(Boolean))];
    const agencies = codes.length
      ? await this.prisma.agency.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } })
      : [];
    const codeToAgency = new Map(agencies.map((a) => [a.code!, a.id]));

    const resolver = await this.sellerResolver();
    const resolveUser = (name?: string | null) => this.resolveSellerId(resolver, name);

    const dealNos = rows.map((r) => (r.dealNo ?? '').trim()).filter(Boolean);
    const existing = await this.prisma.booking.findMany({
      where: { venioDealNo: { in: dealNos } },
      select: { id: true, venioDealNo: true, status: true, deletedAt: true },
    });
    const byNo = new Map(existing.map((b) => [b.venioDealNo!, b]));

    const now = new Date();
    const parseDate = (v: any): Date | null => {
      if (!v || v === '-') return null;
      const d = new Date(v);
      return isNaN(d.getTime()) ? null : d;
    };
    const clean = (v: any): string | null => {
      const s = (v ?? '').toString().trim();
      return s && s !== '-' ? s : null;
    };

    const toCreate: any[] = [];
    const restaged: string[] = []; // see importFromVenio
    let updated = 0, skipped = 0;
    const unresolvedAgencies = new Set<string>();
    const unresolvedEmployees = new Set<string>();
    const batch = await this.prisma.importBatch.create({
      data: { entity: 'booking', source: 'excel_import', importedByUserId: user.id, totalCount: rows.length },
    }).catch(() => null);
    // legacy tag เฉพาะแถวที่สร้างใหม่ (ไม่แตะ update — กันทับ activate)
    const legacyTag = {
      dataSource: 'excel_import', dataScope: 'legacy', reportEligible: false,
      importedByUserId: user.id, importBatchId: batch?.id ?? null, importedAt: now,
    };

    for (const r of rows) {
      const dealNo = (r.dealNo ?? '').trim();
      if (!dealNo) { skipped++; continue; }
      const status = this.mapVenioStage(r.stage, keys);
      const agencyId = codeToAgency.get((r.agencyCode ?? '').trim()) ?? null;
      if (!agencyId && clean(r.agencyName) && !/walk\s*in|online/i.test(r.agencyName)) unresolvedAgencies.add(`${r.agencyCode}=${r.agencyName}`);
      const saleId = resolveUser(r.employeeName);
      if (!saleId && clean(r.employeeName)) unresolvedEmployees.add(r.employeeName);
      // closer = participant คนแรกที่ resolve ได้และไม่ใช่ตัว sale
      const participants: string[] = Array.isArray(r.participants) ? r.participants : [];
      let closerId: string | null = null;
      for (const p of participants) { const id = resolveUser(p); if (id && id !== saleId) { closerId = id; break; } }

      const projects = (clean(r.interest) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      const labels = (clean(r.labels) ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      const isLost = status === 'cancelled';
      const lostReason = isLost ? [clean(r.missedCategory), clean(r.missedReason)].filter(Boolean).join(' — ') || null : null;
      const note = `Venio DealSummary — emp: ${clean(r.employeeName) ?? '-'}${clean(r.latestUpdate) ? ` · ${clean(r.latestUpdate)}` : ''}`;

      const common = {
        dealName: clean(r.buyerName), customerName: clean(r.buyerName),
        sellingPrice: r.value != null && r.value !== '' ? Number(r.value) || 0 : null,
        unitCount: r.quantity != null && Number(r.quantity) > 0 ? Number(r.quantity) : 1,
        // saleId = พนักงานของเรา (Venio employee); resolve ไม่ได้ = null (ไม่โยนให้ importer)
        saleId: saleId ?? null,
        // ชื่อตามไฟล์ เก็บไว้เป็นคอลัมน์ (2026-10-16) — เดิมอยู่ใน note เท่านั้น จึง map ย้อนหลังไม่ได้
        importedSellerName: clean(r.employeeName),
        closerId: closerId ?? null,
        // agentName = เอเจนต์ของ agency (จ่ายค่าคอม) — ไฟล์นี้ไม่มี จึงไม่ตั้ง; ชื่อพนักงานอยู่ใน note แล้ว
        agentName: null,
        projectName: projects[0] ?? null,
        interestedProjects: projects,
        unit: clean(r.unitNo),
        probability: r.prob != null && r.prob !== '' ? Number(r.prob) || 0 : null,
        labels,
        lostReason,
        // วันจริงจาก Venio → filter Date range ใช้งานได้จริง
        createdAt: parseDate(r.createdDate) ?? undefined,   // Created Date
        bookingDate: parseDate(r.dealDate),                 // Deal Date
        expireDate: parseDate(r.expectedCloseDate),         // Expected Close Date
        // Stage Changed ใช้ Close/Effective/Deal date (ดีลปิดเมื่อไหร่)
        stageChangedAt: parseDate(r.closeDate) ?? parseDate(r.effectiveDate) ?? parseDate(r.dealDate) ?? now,
        note,
      };

      const prev = byNo.get(dealNo);
      if (prev) {
        if (prev.deletedAt) { skipped++; continue; }
        await this.prisma.booking.update({
          where: { id: prev.id },
          data: { ...common, agencyId: agencyId ?? undefined, status },
        });
        restaged.push(prev.id);
        updated++;
      } else {
        toCreate.push({
          bookingNo: `VEN-${dealNo}`, venioDealNo: dealNo, source: 'venio',
          status, createdById: user.id,
          ...common,
          agencyId, // createMany ต้องเป็นค่า ไม่ใช่ undefined
          ...legacyTag,
        });
      }
    }

    if (toCreate.length) await this.prisma.booking.createMany({ data: toCreate, skipDuplicates: true });
    await this.unitHolds().syncMany(restaged, 'deal file import');
    if (batch) await this.prisma.importBatch.update({ where: { id: batch.id }, data: { createdCount: toCreate.length, updatedCount: updated, skippedCount: skipped } }).catch(() => {});
    void this.audit.log(user.id, 'create', 'deal', undefined, {
      remark: 'Imported deals from Venio DealSummary file',
      after: { created: toCreate.length, updated, skipped },
    });
    this.realtime.emitChange('deals', {});
    return {
      total: rows.length, created: toCreate.length, updated, skipped,
      unresolvedAgencies: [...unresolvedAgencies].slice(0, 50),
      unresolvedEmployees: [...unresolvedEmployees],
    };
  }

  // ── ค้นลูกค้า (CustomerLead) เพื่อผูกกับดีล ────────────────────────────────
  // Only the customers in this person's sight (owner, 2026-12-10): it returned any customer's name
  // and phone to anyone who typed two letters, and picking one attached it to their deal.
  async leadSearch(user: RequestUser, q: string) {
    const term = (q ?? '').trim();
    if (term.length < 2) return [];
    const inSight = leadSightWhere(await this.sight.sightFor(user));
    const rows = await this.prisma.customerLead.findMany({
      where: {
        ...(inSight ? { AND: [inSight] } : {}),
        OR: [
          { name: { contains: term, mode: 'insensitive' } },
          { firstName: { contains: term, mode: 'insensitive' } },
          { lastName: { contains: term, mode: 'insensitive' } },
          { phone: { contains: term } },
        ],
      },
      select: { id: true, name: true, firstName: true, lastName: true, phone: true, primaryType: true },
      take: 15,
    });
    return rows;
  }

  /** อ่าน/สร้างค่าตั้งต้นของหน้า Deals */
  async getSettings() {
    const row = await this.prisma.dealsSetting.findUnique({ where: { id: 'singleton' } }).catch(() => null);
    return { startDate: row?.startDate ?? null, updatedAt: row?.updatedAt ?? null };
  }

  async updateSettings(user: RequestUser, body: { startDate?: string | null }) {
    const raw = (body?.startDate ?? '').trim();
    if (raw && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      throw new BadRequestException('Start date must be in YYYY-MM-DD format');
    }
    const startDate = raw || null;
    const saved = await this.prisma.dealsSetting.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton', startDate },
      update: { startDate },
    });
    void this.audit.log(user.id, 'update', 'deals_settings', 'singleton', { after: { startDate } });
    return { startDate: saved.startDate, updatedAt: saved.updatedAt };
  }

  /**
   * ดีลที่เก่ากว่าวันเริ่มต้นไม่ต้องขึ้นบอร์ด/รายงาน — ข้อมูลยังอยู่ ไม่ได้ลบ
   * นับจาก createdAt (วันที่ข้อมูลเข้าระบบ) ตรงกับตัวกรอง Date=Created บนหน้าจอ
   */
  private async startDateFilter(): Promise<{ gte: Date } | undefined> {
    const { startDate } = await this.getSettings();
    if (!startDate) return undefined;
    const d = new Date(`${startDate}T00:00:00.000Z`);
    // The floor bounds `createdAt`, a timestamp, so it starts when that day starts in Bangkok.
    return isNaN(d.getTime()) ? undefined : { gte: businessDayStart(d) };
  }

  /**
   * Start-floor as a booking WHERE clause with the SAME "Created" semantics as the explicit
   * Date=Created filter: the linked LEAD's created_at decides (fallback: the deal's own createdAt
   * when it has no lead). Flooring on booking.createdAt alone let deals of PRE-floor customers
   * leak in (booking row created after the floor from an old lead) — they landed in Open and made
   * the default board/report disagree with an explicit From=<floor> filter.
   */
  // Public so that other pages can ask the board's own question — "would this deal be a card?" —
  // by running the board's filter rather than re-implementing it. See departed-deals.service.ts.
  async startDateWhere(): Promise<Record<string, unknown> | undefined> {
    const floor = await this.startDateFilter();
    if (!floor) return undefined;
    const leadIds = (await this.prisma.customerLead.findMany({ where: { createdAt: floor }, select: { id: true } })).map((l) => l.id);
    return {
      OR: [
        ...(leadIds.length ? [{ leadId: { in: leadIds } }] : []),
        { AND: [{ leadId: null }, { createdAt: floor }] },
        /**
         * A deal somebody deliberately put back into play is in play, whatever its date.
         *
         * The floor exists to keep the history that was imported at go-live out of the working
         * board. It is a default about a whole era, not a judgement about one deal — so when a
         * person goes to "Deals the board does not show" and presses the button, the deal appears,
         * which is the one thing that button claims to do. Without this it did not: four of the
         * first five it was used on were older than the floor and stayed invisible.
         *
         * `activatedAt` is only ever set by that action and by activating a legacy customer, so
         * nothing arrives here by accident.
         */
        { activatedAt: { not: null } },
      ],
    };
  }

  /**
   * "Show deals by" and its range, on the board and on its report - one function, so the two count
   * the same deals (board-dates.rules.ts says what each option means). Bangkok days (owner,
   * 2026-11-19): timestamps take the instants, the `@db.Date` columns keep the day keys.
   * `cut`: a source of "worked on" had more rows in the range than are read.
   */
  private async applyDateFilter(where: any, f: { dateField?: string; dateFrom?: string; dateTo?: string }): Promise<{ cut: boolean }> {
    if (!f.dateFrom && !f.dateTo) return { cut: false };
    const range: any = dayRangeFilter(f.dateFrom, f.dateTo) ?? {};
    const instants: any = businessInstants(range) ?? {};
    const option = parseDateOption(f.dateField);
    // Booking has only the scalar `leadId`, no relation to filter through, so the customers are found first.
    const leadsCreated = needsLeadsCreated(option)
      ? (await this.prisma.customerLead.findMany({ where: { createdAt: instants }, select: { id: true } })).map((l) => l.id)
      : [];
    const worked = needsActivity(option) ? await workedBetween(this.prisma, instants) : { dealsWorked: [], leadsWorked: [], cut: false };
    const c = dateCondition(option, range, instants, { leadsCreated, dealsWorked: worked.dealsWorked, leadsWorked: worked.leadsWorked });
    if (c.set) Object.assign(where, c.set);
    if (c.and) (where.AND = where.AND ?? []).push(c.and);
    return { cut: worked.cut };
  }

  // ── Kanban board ───────────────────────────────────────────────────────
  /**
   * Who has to fix what, before the grace period runs out (owner, 2026-10-29).
   *
   * The counts have to agree with the hourly reminder's own log lines, so the deal set comes from
   * `openDealWhere()` — the same builder the nudge uses — and the blanks from `missingDealFields()`,
   * the same list the board badge and the nudge use. See incomplete-deals.ts for why that matters.
   *
   * Unlike the nudge, this asks WITHOUT the seller filter, then separates the sellerless deals: the
   * nudge cannot see them (it has nobody to remind) and they are the group that never fixes itself.
   */
  async incompleteSummary(user: RequestUser) {
    const stages = await this.prisma.dealStage.findMany({ select: { key: true, isWon: true, isLost: true } });
    const openKeys = openStageKeys(stages);
    if (!openKeys.length) {
      return { grace: graceDays(), waveOn: null, summary: summariseIncomplete([], new Map()), sellers: [] };
    }

    const deals = await this.prisma.booking.findMany({
      where: openDealWhere(openKeys),
      take: 2000,
    });
    const leadIds = [...new Set(deals.map((d) => d.leadId).filter(Boolean))] as string[];
    const leads = leadIds.length
      ? await this.prisma.customerLead.findMany({
        where: { id: { in: leadIds } },
        // `dataScope` is here for the budget breakdown: the September conversion skipped imported
        // customers, so whether a free-text budget is legacy is the difference between "already
        // decided" and "never looked at". See budget-backfill.ts.
        select: { id: true, nationality: true, qualBudget: true, dataScope: true },
      })
      : [];
    const leadMap = new Map(leads.map((l) => [l.id, l]));

    const summary = summariseIncomplete(deals as never, leadMap);
    // Budget is the blank most likely to be fixable by a statement rather than by typing, so it is
    // the one broken down: a blank and "3M THB" are both "missing" and need opposite work.
    const budgets = summariseBudgets(leads);

    // names for the rows — the page shows people, not ids
    const saleIds = summary.bySeller.map((r) => r.saleId);
    const users = saleIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: saleIds } }, select: { id: true, name: true } })
      : [];
    const nameOf = new Map(users.map((u) => [u.id, u.name]));

    const oldest = summary.bySeller
      .map((r) => r.oldestIncompleteSince)
      .filter(Boolean)
      .sort()[0] ?? null;

    return {
      grace: graceDays(),
      // the date the reminders start, from the oldest stamp actually present rather than a date
      // written in a comment — it stays right if the grace changes again
      waveOn: waveDate(oldest, graceDays()),
      summary,
      budgets,
      budgetAdvice: budgetAdvice(budgets),
      sellers: summary.bySeller.map((r) => ({ ...r, saleName: nameOf.get(r.saleId) ?? 'Unknown' })),
    };
  }

  /**
   * The deals the board reads, with its filters: the viewer's sight (`dealsInSight`), the legacy
   * filter, the start-date floor, the pipeline, its order and its cap. The board and its calendar
   * (deal-calendar.service.ts) both read through here, so the calendar can never show a deal the board
   * would not. `missing` is applied after the read, by each caller, with `matchesMissingFilter`.
   * `elsewhere: false` skips counting a search on the other pipeline, which only the board says.
   */
  async boardRows(user: RequestUser, f: BoardFilters, opts: { elsewhere?: boolean } = {}) {
    const where: any = { deletedAt: null }; // ดีลที่ถูกลบไม่ขึ้นบอร์ดและไม่ถูกนับในยอด
    const and: any[] = [];
    // multi-assignee: a deal shows on every assigned Sales/Closer's board (via the linked lead's owner/closer lists)
    // the deals in this person's sight (deals/deal-sight.ts); nothing for a manager
    const inSight = await this.dealsInSight(user);
    if (inSight) and.push(inSight);
    if (f.owner) and.push({ OR: await this.ownerOr(f.owner) }); // owner = sale หรือ closer
    if (f.saleId) where.saleId = f.saleId;
    if (f.closerId) where.closerId = f.closerId;
    if (f.agencyId) where.agencyId = f.agencyId;
    if (and.length) where.AND = and; // RBAC + owner filter (ประกอบกับ project/q ด้านล่าง)
    // Tag filter. `labels` is the multi-select: several tags selected mean OR — "show me anything
    // tagged Online or Facebook" — because AND within one group of tags of the same kind answers a
    // question almost nobody asks and silently returns nothing. `label` is the older single-value
    // parameter and still works, so saved links and agency-mobile keep finding data.
    const picked = (f.labels ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (picked.length) where.labels = { hasSome: picked };
    else if (f.label && f.label !== '__none__') where.labels = { has: f.label };
    if (f.project) {
      where.AND = [...(where.AND ?? []), { OR: [{ projectName: { contains: f.project, mode: 'insensitive' } }, { interestedProjects: { has: f.project } }] }];
    }
    if (f.q) {
      // ค้นได้ทั้งชื่อลูกค้า / ชื่อดีล / เลขดีล / เบอร์ / ห้อง / tag / อีเมล (สเปกข้อ 13)
      where.AND = [...(where.AND ?? []), ...(await this.searchTerms(f.q))];
    }
    const now = new Date();
    if (f.nextAction === 'overdue') where.nextFollowUpAt = { lt: now };
    else if (f.nextAction === 'upcoming') where.nextFollowUpAt = { gte: now };
    else if (f.nextAction === 'none') where.nextFollowUpAt = null;

    // label = 'none' → ดีลที่ไม่มี label เลย (ยังรองรับทั้งพารามิเตอร์เดิมและชุดใหม่)
    if (f.label === '__none__' || picked.includes('__none__')) where.labels = { isEmpty: true };

    // probability bucket (Very Low … Very High)
    const PROB: Record<string, [number, number]> = { vlow: [0, 20], low: [21, 40], med: [41, 60], high: [61, 80], vhigh: [81, 100] };
    if (f.probability && PROB[f.probability]) {
      const [lo, hi] = PROB[f.probability];
      where.probability = { gte: lo, lte: hi };
    }

    // stage multi-select (คั่นด้วย comma)
    // Old values still arrive from bookmarks, saved filters and agency-mobile: 'holding' and
    // 'reserve' are translated to the merged stage + sub status so those links keep finding data.
    if (f.stages) {
      const list = f.stages.split(',').map((s) => s.trim()).filter(Boolean);
      if (list.length) {
        const wanted = list.map((v) => normaliseStageFilter(v)!).filter(Boolean);
        const plain = wanted.filter((w) => !w.subStatus).map((w) => w.stage);
        const subs = [...new Set(wanted.filter((w) => w.subStatus).map((w) => w.subStatus!))];
        const or: any[] = [];
        if (plain.length) or.push({ status: { in: plain } });
        if (subs.length) or.push({ status: MERGED_STAGE, subStatus: { in: subs } });
        where.AND = [...(where.AND ?? []), or.length === 1 ? or[0] : { OR: or }];
      }
    }

    // date range ตามชนิดวันที่ที่เลือก — board-dates.rules.ts
    const dated = await this.applyDateFilter(where, f);

    (where.AND = where.AND ?? []).push(NOT_LEGACY);
    // Sales or Online pipeline (owner, 2026-11-30). In the query, before the cap, so each board's
    // totals are its own.
    const pipeline = parsePipeline(f.pipeline);
    // ตัดข้อมูลเก่าออกตามวันเริ่มต้นที่ตั้งไว้ (ใช้ AND กันชนกับตัวกรองวันที่ของผู้ใช้) - each board its own
    // floor: the Online Pipeline also keeps a deal made after the start date (pipeline.rules.ts boardFloor).
    const startFloor = await this.startDateWhere();
    const floorDay = startFloor ? await this.startDateFilter() : undefined;
    const floorOf = (p: Pipeline) => boardFloor(startFloor, p, floorDay);
    let elsewhere: { pipeline: 'sales' | 'online'; count: number } | undefined;
    if (pipeline !== 'all') {
      const onlineLeadIds = (await this.prisma.customerLead.findMany({ where: { leadType: 'online' }, select: { id: true } })).map((l) => l.id);
      // A search that finds nothing here may have found it on the other board (owner, 2026-11-30:
      // "search is not working" - the one deal matching the word was an online lead, so after the
      // split it sat on the Online Pipeline). Count the same search there, with every other filter
      // and the viewer's own visibility, so the page can say where it is. Skipped under `missing`,
      // the one filter applied after the query, where a count would overstate.
      if (f.q?.trim() && !f.missing && opts.elsewhere !== false) {
        const other = pipeline === 'sales' ? 'online' : 'sales';
        const otherFloor = floorOf(other);
        const count = await this.prisma.booking.count({ where: { AND: [{ ...where, AND: [...(where.AND ?? []), ...(otherFloor ? [otherFloor] : [])] }, pipelineWhere(other, onlineLeadIds)!] } });
        elsewhere = { pipeline: other, count };
      }
      (where.AND = where.AND ?? []).push(pipelineWhere(pipeline, onlineLeadIds));
    }
    const floor = floorOf(pipeline);
    if (floor) (where.AND = where.AND ?? []).push(floor);
    // Capped, and it says so: the totals below are summed from these rows, so a silent cut
    // would understate the pipeline on screen with nothing to hint at it.
    const read = applyCap(
      await this.prisma.booking.findMany({ where, orderBy: { updatedAt: 'desc' }, take: cappedTake(LIST_CAP.board) }),
      LIST_CAP.board,
    );
    return { read, pipeline, elsewhere, dated };
  }

  async board(user: RequestUser, f: BoardFilters) {
    const stages = await this.prisma.dealStage.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } });
    const { read, pipeline, elsewhere, dated } = await this.boardRows(user, f);
    const deals = read.rows;
    const now = new Date();

    // ชื่อ sale/closer/agency
    const userIds = [...new Set(deals.flatMap((d) => [d.saleId, d.closerId]).filter(Boolean))] as string[];
    const agencyIds = [...new Set(deals.map((d) => d.agencyId).filter(Boolean))] as string[];
    // ลูกค้า (Lead) ที่ผูกกับดีล — เอาสถานะมาโชว์บนการ์ด ไม่งั้นสองฝั่งไม่เชื่อมกันเลย
    const leadIds = [...new Set(deals.map((d) => d.leadId).filter(Boolean))] as string[];
    const [users, agencies, leads] = await Promise.all([
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      leadIds.length ? this.prisma.customerLead.findMany({
        where: { id: { in: leadIds } },
        select: {
          id: true, name: true, status: true, dealStages: true, quotationStatus: true, ownerIds: true, closerIds: true, leadType: true, nationality: true, qualBudget: true,
          // the card's follow-up and where the customer came from
          nextFollowUpAt: true, onlineChannel: true, dataSource: true,
        },
      }) : [],
    ]);
    const leadMap = new Map(leads.map((l) => [l.id, l]));
    const uName = new Map(users.map((u) => [u.id, u.name]));
    const aName = new Map(agencies.map((a) => [a.id, a.name]));
    // All assigned Sales/Closers come from the LEAD's owner/closer lists (Employee ids) → resolve names
    const empIds = [...new Set(leads.flatMap((l) => [...(l.ownerIds ?? []), ...(l.closerIds ?? [])]))] as string[];
    const emps = empIds.length ? await this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } }) : [];
    const empName = new Map(emps.map((e) => [e.id, e.name]));

    // New vs Existing customer (D4): a deal's lead is "existing" if it has a WON booking OTHER than this deal.
    const wonKeys = (await this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } })).map((s) => s.key);
    const wonBk = leadIds.length && wonKeys.length
      ? await this.prisma.booking.findMany({ where: { leadId: { in: leadIds }, deletedAt: null, status: { in: wonKeys } }, select: { id: true, leadId: true } })
      : [];
    const wonByLead = new Map<string, string[]>();
    for (const b of wonBk) { if (!b.leadId) continue; const arr = wonByLead.get(b.leadId) ?? []; arr.push(b.id); wonByLead.set(b.leadId, arr); }
    const customerKindOf = (d: (typeof deals)[number]): 'new' | 'existing' =>
      (d.leadId ? wonByLead.get(d.leadId) ?? [] : []).some((wid) => wid !== d.id) ? 'existing' : 'new';

    // Lead source for THIS deal: agency (has agency) → agency; else the deal's own source or the lead's leadType.
    const sourceOfDeal = (d: (typeof deals)[number]): 'agency' | 'online' | 'walk_in' | 'other' => {
      if (d.agencyId) return 'agency';
      const raw = d.customerSource || (d.leadId ? leadMap.get(d.leadId)?.leadType ?? null : null);
      return raw === 'online' ? 'online' : raw === 'agency' ? 'agency' : raw === 'walk_in' ? 'walk_in' : 'other';
    };
    // The latest visit on each card (owner, 2026-11-26: "show date and time of the customer
    // information, including the photo from the visit, and the report"). The deal's own visits
    // first, then the customer's — a visit logged before the deal existed is still about them.
    // One query for the whole board, newest first; the first hit per deal wins.
    // The whole read is wrapped, not just the promise: the visits are extra information on a card,
    // and a missing model (an older client, a test fake) throws before there is a promise to catch.
    // The board without them is still the board; the board as a 500 is not.
    const dealIds = deals.map((d) => d.id);
    type CardVisit = {
      id: string; visitAt: Date; bookingId: string | null; leadId: string | null; saleId: string | null; createdById: string; photos: unknown; result: string | null; note: string | null; feedback: string | null; status: string;
      nextVisitDate: Date | null; nextVisitTime: string | null; nextPlanStatus: string | null;
      meetingMode: string | null; visitType: string | null; visitProjectIds: string[]; projectId: string | null;
      location?: string | null; locationDetail?: string | null; agencyId?: string | null;
    };
    let visits: CardVisit[] = [];
    try {
      visits = dealIds.length
        ? await this.prisma.officeVisit.findMany({
            where: { deletedAt: null, OR: [{ bookingId: { in: dealIds } }, ...(leadIds.length ? [{ leadId: { in: leadIds } }] : [])] },
            orderBy: { visitAt: 'desc' },
            take: 3000,
            select: {
              id: true, visitAt: true, bookingId: true, leadId: true, saleId: true, createdById: true, photos: true, result: true, note: true, feedback: true, status: true,
              nextVisitDate: true, nextVisitTime: true, nextPlanStatus: true, ...JOURNEY_VISIT_SELECT,
              location: true, locationDetail: true, agencyId: true,
            },
          })
        : [];
    } catch (e) {
      this.logger.warn(`Deal board: latest visits unavailable — ${(e as Error).message}`);
    }
    const visitByDeal = new Map<string, CardVisit>();
    const visitByLead = new Map<string, CardVisit>();
    for (const v of visits) {
      if (v.bookingId && !visitByDeal.has(v.bookingId)) visitByDeal.set(v.bookingId, v);
      if (v.leadId && !visitByLead.has(v.leadId)) visitByLead.set(v.leadId, v);
    }
    // Where each card's visit was, with a map pin (owner, 2026-12-30 - visit-place.rules.ts): the
    // agencies and projects of the visits the cards show, one read each for the whole board. Extra
    // information again, so a failed read leaves the place without its pin, never the board a 500.
    const shownVisits = [...new Set([...visitByDeal.values(), ...visitByLead.values()])];
    const placeAgencyIds = [...new Set(shownVisits.filter((v) => v.location === 'agency' && v.agencyId).map((v) => v.agencyId as string))];
    const placeProjectIds = [...new Set(shownVisits
      .filter((v) => v.location === 'project' || v.meetingMode === 'project_visit')
      .flatMap((v) => [...(v.visitProjectIds ?? []), ...(v.projectId ? [v.projectId] : [])]))];
    const [placeAgencies, placeProjects] = await Promise.all([
      placeAgencyIds.length
        ? Promise.resolve().then(() => this.prisma.agency.findMany({ where: { id: { in: placeAgencyIds } }, select: { id: true, name: true, latitude: true, longitude: true, address: true } })).catch(() => [])
        : [],
      placeProjectIds.length
        ? Promise.resolve().then(() => this.prisma.project.findMany({ where: { id: { in: placeProjectIds } }, select: { id: true, name: true, location: true } })).catch(() => [])
        : [],
    ]);
    const placeAgency = new Map((placeAgencies ?? []).map((a) => [a.id, a]));
    const placeProject = new Map((placeProjects ?? []).map((p) => [p.id, p]));
    const placeOf = (v: CardVisit) => visitPlaceOf(v, {
      agency: v.agencyId ? placeAgency.get(v.agencyId) ?? null : null,
      projects: [...new Set([...(v.visitProjectIds ?? []), ...(v.projectId ? [v.projectId] : [])])]
        .map((id) => placeProject.get(id)).filter((p): p is NonNullable<typeof p> => !!p),
    });
    const latestVisitOf = (d: (typeof deals)[number]) => {
      const v = visitByDeal.get(d.id) ?? (d.leadId ? visitByLead.get(d.leadId) : undefined);
      if (!v) return null;
      const report = (v.result || v.note || v.feedback || '').trim();
      return {
        id: v.id,
        at: v.visitAt,
        photos: photoUrls(v.photos, 3),
        report: report ? (report.length > 160 ? `${report.slice(0, 157)}…` : report) : null,
        completed: v.status === 'completed',
        place: placeOf(v),
      };
    };
    // What the seller last wrote about this deal or its customer, wherever it was written
    // (2026-12-08): the visit alone left a deal worked by phone and chat with nothing on its card.
    const reports = await loadSellerReports(this.prisma as never, deals, visits, (why) => this.logger.warn(`Deal board: seller reports unavailable — ${why}`));
    const authorIds = [...new Set([...reports.values()].map((r) => r.byId).filter((id): id is string => !!id && !uName.has(id)))];
    const authors = authorIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } }).catch(() => [])
      : [];
    for (const a of authors) uName.set(a.id, a.name);
    const sellerReportOf = (d: (typeof deals)[number]) => {
      const r = reports.get(d.id);
      return r ? { kind: r.kind, text: r.text, at: r.at, by: r.byId ? uName.get(r.byId) ?? null : null } : null;
    };

    // When somebody last worked on each deal (last-activity.rules.ts): the card says it, and each
    // column is ordered by it rather than by `updatedAt`, which the hourly reminder also moves.
    const lastActivity = await lastActivities(this.prisma, deals).catch((e) => {
      this.logger.warn(`Deal board: last activity unavailable — ${(e as Error).message}`);
      return new Map();
    });
    // Seller follow-ups still open on the visits above, which ring until somebody reports
    // (card-follow-up.rules.ts). Wrapped like the visits: extra information, never a 500.
    let openSellerFollowUps: { originId: string; dueAt: Date }[] = [];
    try {
      openSellerFollowUps = visits.length
        ? await this.prisma.sellerFollowUp.findMany({
            where: { originType: 'office_visit', originId: { in: visits.map((v) => v.id) }, closedAt: null },
            select: { originId: true, dueAt: true },
          })
        : [];
    } catch (e) {
      this.logger.warn(`Deal board: seller follow-ups unavailable — ${(e as Error).message}`);
    }
    const sellerDue = new Map<string, Date>(openSellerFollowUps.map((r) => [r.originId, r.dueAt]));
    const closedStage = new Set(stages.filter((s) => s.isWon || s.isLost).map((s) => s.key));
    const followUpOf = (d: (typeof deals)[number]) => {
      const lead = d.leadId ? leadMap.get(d.leadId) : null;
      const last = visitByDeal.get(d.id) ?? (d.leadId ? visitByLead.get(d.leadId) : undefined);
      const mine = visits.filter((v) => v.bookingId === d.id || (d.leadId && v.leadId === d.leadId));
      const candidates: { at: Date | null | undefined; source: FollowUpSource }[] = [
        { at: d.nextFollowUpAt, source: 'deal' },
        { at: lead?.nextFollowUpAt, source: 'customer' },
        {
          at: last?.nextVisitDate && planOpen(last.nextPlanStatus)
            // a plan with a day and no time is owed by the end of that day, not from its first minute
            ? dueAtOf(last.nextVisitDate, /^\d{2}:\d{2}$/.test(last.nextVisitTime ?? '') ? last.nextVisitTime! : '23:59')
            : null,
          source: 'visit',
        },
        ...mine.map((v) => ({ at: sellerDue.get(v.id), source: 'seller' as FollowUpSource })),
      ];
      return cardFollowUp(candidates, now, closedStage.has(d.status) || !!d.soldAt);
    };
    const showRespondIo = !respondIoHidden();
    const journeys = await loadJourneys(
      this.prisma, deals as never, (id) => leadMap.get(id)?.leadType, now, visits,
    ).catch((e) => {
      this.logger.warn(`Deal board: journeys unavailable — ${(e as Error).message}`);
      return new Map();
    });

    const card = (d: (typeof deals)[number]) => ({
      customerKind: customerKindOf(d),
      /** When the customer was put on the board — the deal's creation, with its time. */
      createdAt: d.createdAt,
      latestVisit: latestVisitOf(d),
      sellerReport: sellerReportOf(d),
      isRepeat: d.isRepeat ?? false,
      source: sourceOfDeal(d),
      id: d.id, bookingNo: d.bookingNo, dealName: d.dealName, stage: d.status,
      subStatus: d.subStatus, // Phase 1 — Holding vs Reservation inside the merged column
      customerName: d.customerName, customerPhone: d.customerPhone,
      agencyId: d.agencyId, agencyName: d.agencyId ? aName.get(d.agencyId) ?? null : null,
      agentName: d.agentName ?? null, // เอเจนต์ผู้แนะนำ (จ่ายค่าคอม)
      // From the linked customer — the deal dialog writes nationality there; budget is the customer's
      // qualifying budget as typed. Read from the leads already loaded above, so no extra query.
      nationality: d.leadId ? leadMap.get(d.leadId)?.nationality ?? null : null,
      budget: d.leadId ? leadMap.get(d.leadId)?.qualBudget ?? null : null,
      projects: [...new Set([...(d.interestedProjects ?? []), ...(d.projectName ? [d.projectName] : [])])],
      saleId: d.saleId, saleName: d.saleId ? uName.get(d.saleId) ?? null : null,
      closerId: d.closerId, closerName: d.closerId ? uName.get(d.closerId) ?? null : null,
      // ── ALL assigned Sales/Closers (multi-assignee) — from the lead's owner/closer lists ──
      assignedSales: (() => {
        const l = d.leadId ? leadMap.get(d.leadId) : null;
        if (l?.ownerIds?.length) return l.ownerIds.map((id) => ({ id, name: empName.get(id) ?? '—' }));
        return d.saleId ? [{ id: d.saleId, name: uName.get(d.saleId) ?? '—' }] : [];
      })(),
      assignedClosers: (() => {
        const l = d.leadId ? leadMap.get(d.leadId) : null;
        if (l?.closerIds?.length) return l.closerIds.map((id) => ({ id, name: empName.get(id) ?? '—' }));
        return d.closerId ? [{ id: d.closerId, name: uName.get(d.closerId) ?? '—' }] : [];
      })(),
      unitCount: d.unitCount ?? 1,
      // A2 — the card shows what THIS deal is worth in its own terms: a sale's net price, a
      // rental's total contract rent. A rental showing a blank value would read as a data problem.
      // Column and board totals below keep the two apart; this figure is never summed across kinds.
      dealType: dealTypeOf(d),
      value: contractValueOf(d),
      rentMonthly: d.rentMonthly ?? null,
      rentMonths: d.rentMonths ?? null,
      labels: d.labels ?? [],
      probability: d.probability,
      nextFollowUpAt: d.nextFollowUpAt,
      overdue: !!d.nextFollowUpAt && d.nextFollowUpAt < now,
      updatedAt: d.updatedAt,
      /** The earliest open follow-up wherever it was written, and how late (card-follow-up.rules.ts). */
      followUp: followUpOf(d),
      /** When somebody last worked on it, and what that was (last-activity.rules.ts). */
      lastActivity: lastActivity.get(d.id) ?? null,
      /** Manual, automatic or imported, and the channel (lead-source.rules.ts). */
      leadSource: leadSourceOf(d.leadId ? leadMap.get(d.leadId) : null, showRespondIo),
      /** The furthest step of the customer's journey (journey.rules.ts). */
      journey: journeys.get(d.id)?.current ?? null,
      // ── เชื่อมกับ Leads ──
      leadId: d.leadId ?? null,
      lead: d.leadId && leadMap.get(d.leadId)
        ? {
            id: d.leadId,
            name: leadMap.get(d.leadId)!.name,
            status: leadMap.get(d.leadId)!.status,
            stages: leadMap.get(d.leadId)!.dealStages ?? [],
            quotationStatus: leadMap.get(d.leadId)!.quotationStatus,
          }
        : null,
      // What is still blank on this deal, so the card can say WHICH fields rather than only that
      // something is missing — the same list the hourly nudge sends and the filter matches on.
      missingFields: missingDealFields(d as never, d.leadId ? leadMap.get(d.leadId) : null),
    });

    // "Missing info" filter (owner, 2026-09-29): only deals whose customer still has no nationality, or
    // no budget range — blank, or old free text that was never turned into a range. A deal with no
    // linked customer counts as missing both. Columns and totals below count only what is shown.
    // ONE definition of complete, in deal-completeness.ts, shared with the card badge and the
    // hourly nudge. This filter used to check two customer fields and nothing else while the label
    // on screen said "Missing info" (owner, 2026-10-26).
    const lacks = (d: (typeof deals)[number]) =>
      missingDealFields(d as never, d.leadId ? leadMap.get(d.leadId) : null);
    const kept = !f.missing ? deals : deals.filter((d) => matchesMissingFilter(lacks(d), f.missing!));

    const byStage = new Map<string, ReturnType<typeof card>[]>();
    for (const d of kept) {
      if (!byStage.has(d.status)) byStage.set(d.status, []);
      byStage.get(d.status)!.push(card(d));
    }
    // Most recently worked on first (owner, 2026-12-10, 62.jpg).
    for (const list of byStage.values()) list.sort(byLastActivity);

    const columns = stages.map((s) => {
      const list = byStage.get(s.key) ?? [];
      // A2 — `value` stays the SALES total so the board reads the same as it always has, and rental
      // is its own figure beside it. One mixed number here would quietly misstate the pipeline.
      const split = splitContractValues(list);
      return {
        ...s,
        deals: list,
        count: list.length,                                        // จำนวน deal
        units: list.reduce((n, d) => n + (d.unitCount || 0), 0),   // จำนวน unit
        value: split.salesValue,                                   // มูลค่ารวม (ขาย)
        rentalValue: split.rentalValue,                             // มูลค่าสัญญาเช่า — แยกจากยอดขาย
        rentalDeals: split.rentalDeals,
      };
    });
    // ดีลที่ stage ไม่ตรงกับ column ไหนเลย (เช่น stage ถูกปิดใช้งาน) — อย่าให้หายเงียบ
    const known = new Set(stages.map((s) => s.key));
    const orphans = kept.filter((d) => !known.has(d.status)).map(card);

    // A2 — `value` remains the sales total; a lease is counted beside it, not inside it
    const boardSplit = splitValues(kept);
    // The Online Pipeline's first column: online leads with no deal yet (2026-12-12). Customers, not
    // deals - nothing below counts them. Here, not in boardRows: the calendar never shows them.
    const newLeads = pipeline === 'online' ? await this.newLeadsColumn(user, f) : undefined;

    return {
      pipeline,
      columns,
      orphans,
      ...(newLeads ? { newLeads } : {}),
      ...(elsewhere ? { elsewhere } : {}),
      // "Worked on" in this range named more deals or customers than are read (last-activity.ts):
      // the page says the date filter may be missing some, rather than present a short board as whole.
      ...(dated.cut ? { dateCut: true } : {}),
      // `truncated` means there is at least one more deal than these rows — never a count of how
      // many more. A figure presented as a total when it is not is the thing this guards against.
      truncated: read.truncated,
      cap: LIST_CAP.board,
      totals: {
        count: kept.length,
        units: kept.reduce((n, d) => n + (d.unitCount || 0), 0),
        value: boardSplit.salesValue,
        rentalValue: boardSplit.rentalValue,
        rentalDeals: boardSplit.rentalDeals,
      },
    };
  }

  /**
   * "New leads - no deal yet" on the Online Pipeline (new-leads.rules.ts says which customers). The
   * viewer's sight is the customer rule (common/customer-sight.ts): a manager every customer, anyone
   * else the customers in their sight - the same ones Create Deal lets them make a deal for. A filter
   * only a deal can answer hides the column; a failed read is said on the column, and the deals board
   * still stands.
   */
  private async newLeadsColumn(user: RequestUser, f: BoardFilters): Promise<NewLeadsColumn> {
    const hiddenBy = newLeadsHiddenBy(f);
    if (hiddenBy.length) return hiddenColumn(hiddenBy);
    try {
      const sightWhere = leadSightWhere(await this.sight.sightFor(user));
      const inSight = sightWhere
        ? (await this.prisma.customerLead.findMany({ where: { AND: [sightWhere, { leadType: 'online' }] }, select: { id: true } })).map((l) => l.id)
        : null;
      // the board's own ids for a person: a User id, matched on the customer by employee id and user id (ownerOr)
      const person = async (userId?: string) => {
        if (!userId) return undefined;
        const emp = await this.prisma.employee.findFirst({ where: { userId }, select: { id: true } }).catch(() => null);
        return emp ? [emp.id, userId] : [userId];
      };
      // only "Any date" and "Customer came in" reach here (newLeadsHiddenBy): the day the customer came in
      const arrived = businessInstants(dayRangeFilter(f.dateFrom, f.dateTo));
      return await readNewLeads(this.prisma, {
        pileIds: await importPileIds(this.prisma),
        floor: (await this.startDateFilter())?.gte,
        arrived,
        inSight,
        owner: await person(f.owner),
        sale: await person(f.saleId),
        closer: await person(f.closerId),
        project: f.project?.trim() || undefined,
        words: f.q?.trim() ? dealSearchWords(f.q) : [],
        showRespondIo: !respondIoHidden(),
        cap: NEW_LEADS_CAP,
      });
    } catch (e) {
      this.logger.warn(`Online Pipeline: new leads unavailable — ${(e as Error).message}`);
      return unavailableColumn();
    }
  }

  // #10 — Closed Deals module: ดีลที่ปิดแล้ว (won) แยกออกจาก Kanban + search/filter/stats
  async closedDeals(user: RequestUser, f: { q?: string; owner?: string; agencyId?: string; from?: string; to?: string; status?: string; project?: string; nationality?: string }) {
    const wonKeys = (await this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } })).map((s) => s.key);
    const lostKeys = (await this.prisma.dealStage.findMany({ where: { isLost: true }, select: { key: true } })).map((s) => s.key);
    const statusKeys = f.status === 'lost' ? lostKeys : f.status === 'all' ? [...wonKeys, ...lostKeys] : wonKeys;
    // Imported history (`legacy`) is left out, as on the board and the other Booking tabs
    // (2026-12-09): it is on /venio, and here nothing kept it out of "Won deals".
    // The start date does not apply: a sale made is a sale made, whenever its customer arrived.
    const where: any = { deletedAt: null, dataScope: { not: 'legacy' }, status: { in: statusKeys.length ? statusKeys : ['completed'] } };
    const and: any[] = [];
    // This is the Sold tab of the Booking page, which the sales team may open since 2026-12-15 (#15):
    // a seller sees the deals they are on, as seller or closer, and a team leader the team's
    // (booking/booking-list.rules.ts `bookingPageSightWhere`); management every deal.
    const sight = await this.sight.sightFor(user, { deals: false });
    const inSight = bookingPageSightWhere(sight);
    if (inSight) and.push(inSight);
    if (f.owner) and.push({ OR: await this.ownerOr(f.owner) });
    if (f.agencyId) where.agencyId = f.agencyId;
    // Project (owner, 2026-10-02). A deal carries the unit's project and the projects the customer was
    // interested in; either counts, so a deal shown under a project elsewhere is found here too.
    if (f.project) and.push({ OR: [{ projectName: f.project }, { interestedProjects: { has: f.project } }] });
    // Nationality (owner, 2026-10-02). It is the customer's, kept on the linked CustomerLead, and
    // Booking holds only the scalar leadId with no relation to filter through — so the matching
    // leads are looked up first. A nationality nobody has yields an empty list rather than
    // everything, which is why the ids are narrowed even when none come back.
    if (f.nationality) {
      const leads = await this.prisma.customerLead.findMany({
        where: { nationality: { equals: f.nationality, mode: 'insensitive' } },
        select: { id: true },
      });
      and.push({ leadId: { in: leads.map((l) => l.id) } });
    }
    if (f.q) {
      // The same definition of "search a deal" the board uses — this list was narrower (deal name,
      // customer name, booking number only), so a deal findable on the board was not findable here.
      and.push({ AND: await this.searchTerms(f.q) });
    }
    const closed = businessInstants(dayRangeFilter(f.from, f.to)); // stageChangedAt is a timestamp
    if (closed) where.stageChangedAt = closed; // วันที่ปิดดีล
    if (and.length) where.AND = and;

    const read = applyCap(
      await this.prisma.booking.findMany({ where, orderBy: { stageChangedAt: 'desc' }, take: cappedTake(LIST_CAP.closedDeals) }),
      LIST_CAP.closedDeals,
    );
    const deals = read.rows;
    const userIds = [...new Set(deals.flatMap((d) => [d.saleId, d.closerId]).filter(Boolean))] as string[];
    const agencyIds = [...new Set(deals.map((d) => d.agencyId).filter(Boolean))] as string[];
    const leadIds = [...new Set(deals.map((d) => d.leadId).filter(Boolean))] as string[];
    // The project a deal was entered against is `projectId`; `projectName` holds only a typed
    // "Other" project. Reading the name alone left 38 of 109 sold deals with no project, which is
    // half of what the Mango match needs (2026-11-26).
    const projectIds = [...new Set(deals.map((d) => d.projectId).filter(Boolean))] as string[];
    const projectNameOf = new Map(
      (projectIds.length ? await this.prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }) : [])
        .map((p) => [p.id, p.name]),
    );
    const [users, agencies, leads] = await Promise.all([
      // photoUrl (owner, 2026-10-02): management asked for the staff face beside the name in every
      // report, and it was on Seller Performance only.
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, photoUrl: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      leadIds.length ? this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, nationality: true } }) : [],
    ]);
    const uName = new Map(users.map((u) => [u.id, u.name]));
    const uPhoto = new Map(users.map((u) => [u.id, u.photoUrl]));
    const aName = new Map(agencies.map((a) => [a.id, a.name]));
    const leadNat = new Map(leads.map((l) => [l.id, l.nationality]));
    const wonSet = new Set(wonKeys);
    const items = deals.map((d) => ({
      id: d.id, bookingNo: d.bookingNo, dealName: d.dealName, stage: d.status,
      subStatus: d.subStatus, // Phase 1 — Holding vs Reservation inside the merged column
      outcome: wonSet.has(d.status) ? 'won' : 'lost',
      customerName: d.customerName, customerPhone: d.customerPhone,
      agencyName: d.agencyId ? aName.get(d.agencyId) ?? null : null,
      saleName: d.saleId ? uName.get(d.saleId) ?? null : null,
      salePhotoUrl: d.saleId ? uPhoto.get(d.saleId) ?? null : null,
      closerName: d.closerId ? uName.get(d.closerId) ?? null : null,
      closerPhotoUrl: d.closerId ? uPhoto.get(d.closerId) ?? null : null,
      nationality: d.leadId ? leadNat.get(d.leadId) ?? null : null,
      projectName: d.projectName || (d.projectId ? projectNameOf.get(d.projectId) ?? null : null),
      units: d.unitCount ?? 1,
      // A2 — this row's own worth: a sale's net price, a rental's total contract rent
      dealType: dealTypeOf(d),
      value: contractValueOf(d),
      reason: d.lostReason ?? null,
      unit: d.unit ?? null, // the room, which is what Mango can be matched on
      closedAt: d.stageChangedAt, createdAt: d.createdAt,
    }));
    const won = items.filter((i) => i.outcome === 'won');
    // A2 — closed sales and closed leases are two figures. `value` keeps its meaning (sales), so
    // every saved view and export that reads it still reports what it always reported.
    const wonSplit = splitContractValues(won);
    const stats = {
      total: items.length,
      won: won.length,
      lost: items.length - won.length,
      value: wonSplit.salesValue,
      rentalValue: wonSplit.rentalValue,
      rentalDeals: wonSplit.rentalDeals,
      units: won.reduce((n, i) => n + (i.units || 0), 0),
    };

    // ── reconcile against Mango (owner, 2026-10-26) ───────────────────────────────────────────
    //
    // This page shows what was entered HERE. Mango is where the sale legally exists — its contract
    // number, its dates, its money — and the two were never compared, so a deal could sit here as
    // won while Mango had it cancelled or had no record of it.
    //
    // Mango's own health travels with the result on purpose. With no Mango rows every line would
    // otherwise read "not in Mango", which looks like a hundred findings and is really one broken
    // integration. The read is wrapped because a failure here must not take the page down: Closed
    // Deals is useful without the Mango column, and `connected: false` makes the page say why.
    const mango = await this.mangoForClosedDeals();
    // The comparison window comes from the deals actually shown, not from the filter: this page
    // defaults to no date range, and without a window "in Mango with no deal here" would compare
    // every Mango sale ever made against one page of deals. Mango holds EVERY sale the company
    // made while this app holds the ones it was asked to track, so that list would be hundreds of
    // ordinary direct sales under a heading that reads as an accusation.
    const rec = reconcile(items, mango.rows, mango.health, windowOf(items.map((i) => i.closedAt)));
    // "In Mango with no deal here" is every Mango sale of the period that the deals ON THIS PAGE do
    // not claim - the company's sales, with their buyers and sellers. Against one seller's own deals
    // that is everybody else's sales, so it is management's alone (#15).
    const mangoOnly = sight.all ? rec.mangoOnly : [];

    return {
      items: rec.items,
      stats,
      mango: {
        ...mango.health,
        summary: { ...rec.summary, mangoOnly: mangoOnly.length },
        // Sold in Mango with no deal here to claim it — the same shape as an unmatched booking
        // event: money taken with nobody credited.
        only: mangoOnly.slice(0, 200).map((r) => ({
          maincode: r.maincode, docno: r.docno,
          contractNumber: r.contractNumber ?? r.bookNumber ?? null,
          projectName: r.projectName ?? null, room: r.room ?? r.unitCode ?? null,
          customerName: r.customerName ?? null, saleName: r.saleName ?? null,
          netAmount: r.netAmount ?? null,
          contractDate: r.contractDate ?? null, transferDate: r.transferDate ?? null,
        })),
        onlyTruncated: mangoOnly.length > 200,
        basis: MANGO_MATCH_BASIS,
        onlyBasis: MANGO_ONLY_BASIS,
      },
      truncated: read.truncated,
      cap: LIST_CAP.closedDeals,
    };
  }

  /**
   * The cached Mango sales, with how healthy that cache is.
   *
   * Read straight from the table the nightly sync writes — never a live call to Mango from a page
   * request, which would put this page at the mercy of an ERP session. `connected` is the
   * credentials being present; `rows` and `lastSyncedAt` are whether the sync has ever actually
   * delivered anything, which is the part that has been wrong before.
   */
  private async mangoForClosedDeals() {
    const unavailable = {
      rows: [] as unknown as Parameters<typeof reconcile>[1],
      health: { connected: mangoConnected(), rows: 0, lastSyncedAt: null as Date | null },
    };
    // The WHOLE read is wrapped, not each call. A per-call `.catch()` looks like it covers this and
    // does not: if the Prisma client has no `mangoSale` model — a client generated before the table
    // existed — then `this.prisma.mangoSale` is undefined and the property access throws before
    // there is any promise to catch. Closed Deals is useful without the Mango column; it is not
    // useful as a 500. Found 2026-10-26 when five existing suites went red at once.
    try {
      const rows = await this.prisma.mangoSale.findMany({ take: 20000 });
      const last = await this.prisma.mangoSale.findFirst({
        orderBy: { syncedAt: 'desc' }, select: { syncedAt: true },
      });
      return {
        rows: rows as unknown as Parameters<typeof reconcile>[1],
        health: {
          connected: mangoConnected(),
          rows: rows.length,
          lastSyncedAt: last?.syncedAt ?? null,
        },
      };
    } catch (e) {
      this.logger.warn(`Closed Deals: Mango figures unavailable — ${(e as Error).message}`);
      return unavailable;
    }
  }

  // #10 / HR-00040 — restore a closed deal back into the pipeline (managers only)
  /**
   * The nationalities actually recorded on customers, trimmed and de-duplicated case-insensitively,
   * keeping the spelling that appears first alphabetically as the label (owner, 2026-10-02).
   *
   * Nationality is typed through a country picker, but 390 of 401 customers have none and the few
   * that do were partly filled in by hand, so "thailand" and "Thailand" both exist. Offering both as
   * separate choices would be a filter that misses half its own rows. The filter itself matches
   * case-insensitively for the same reason.
   */
  async nationalitiesInUse(): Promise<string[]> {
    const rows = await this.prisma.customerLead.findMany({
      where: { nationality: { not: null } },
      select: { nationality: true },
    });
    const byKey = new Map<string, string>();
    for (const r of rows) {
      const raw = (r.nationality ?? '').trim();
      if (!raw) continue;
      const key = raw.toLowerCase();
      if (!byKey.has(key)) byKey.set(key, raw);
    }
    return [...byKey.values()].sort((a, b) => a.localeCompare(b));
  }

  async restoreDeal(user: RequestUser, id: string) {
    // A closer keeps the right to restore - on a deal in their sight (owner, 2026-12-10).
    if (!this.writesLikeManager(user)) throw new NotFoundException('Only Management can restore deals');
    const deal = await this.prisma.booking.findUnique({
      where: { id }, select: { id: true, saleId: true, closerId: true, createdById: true, leadId: true },
    });
    if (!deal) throw new NotFoundException('Deal not found');
    await this.assertDealAccess(user, deal);
    const restored = await this.prisma.booking.update({
      where: { id },
      data: { status: 'open', stageChangedAt: new Date(), lostReason: null },
    });
    // Back to `open` from wherever it was - a won deal restored this way stops holding.
    await this.syncUnitHold(id).catch((e) =>
      this.logger.warn(`syncUnitHold(${id}) after restore failed: ${(e as Error).message}`),
    );
    return restored;
  }


  // ── Phase 1 · Convert to Sold Deal ─────────────────────────────────────────
  /**
   * What the wizard needs to draw itself, and what is still missing on this deal.
   * Agents come back filtered to the chosen agency — the same filter the server enforces.
   */
  async soldDealContext(user: RequestUser, id: string, agencyId?: string) {
    const deal = await this.prisma.booking.findUnique({ where: { id } });
    if (!deal || deal.deletedAt) throw new NotFoundException('Deal not found');
    // The wizard shows the deal's customer, so it takes the deal's own read rule.
    await this.assertDealAccess(user, deal);
    // The agency dropdown: the agencies in this person's sight, plus the deal's own (owner,
    // 2026-12-10) - it listed every active agency in the company. A manager still gets them all.
    const inSight = agencySightWhere(await this.sight.sightFor(user));
    const agencyWhere = inSight
      ? { status: 'active', OR: [inSight, ...(deal.agencyId ? [{ id: deal.agencyId }] : [])] }
      : { status: 'active' };
    const agencies = await this.prisma.agency.findMany({ where: agencyWhere as never, select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } });
    // agents only of an agency that is offered, so the query string cannot open another agency's people
    const agentsOf = agencyId && (agencyId === deal.agencyId || agencies.some((a) => a.id === agencyId)) ? agencyId : null;
    const [agents, units] = await Promise.all([
      agentsOf
        ? this.prisma.agencyStaff.findMany({ where: { agencyId: agentsOf }, select: { id: true, name: true, phone: true, agencyId: true }, orderBy: { name: 'asc' } })
        : Promise.resolve([]),
      deal.projectName
        ? this.prisma.unit.findMany({
            where: pickableUnitWhere(deal.projectName, id),
            select: { id: true, room: true, roomType: true, status: true, priceTC: true, bookingId: true },
            orderBy: { room: 'asc' }, take: 500,
          })
        : Promise.resolve([]),
    ]);
    return {
      deal: {
        id: deal.id, bookingNo: deal.bookingNo, customerName: deal.customerName, projectName: deal.projectName,
        unit: deal.unit, unitId: deal.unitId, sellingPrice: deal.sellingPrice, saleId: deal.saleId, closerId: deal.closerId,
        agencyId: deal.agencyId, agencyStaffId: deal.agencyStaffId, quotaCategory: deal.quotaCategory,
        contractDate: deal.contractDate, contractNo: deal.contractNo, specialRequest: deal.specialRequest,
        contractFileUrl: deal.contractFileUrl, status: deal.status, subStatus: deal.subStatus, soldAt: deal.soldAt,
      },
      quotaCategories: QUOTA_CATEGORIES,
      agencies,
      agents,
      units,
      missing: missingForSoldDeal({
        customerName: deal.customerName, unitId: deal.unitId, unitLabel: deal.unit, sellingPrice: deal.sellingPrice,
        leadSource: deal.agencyId ? 'agency' : null, saleId: deal.saleId, closerId: deal.closerId,
        agencyId: deal.agencyId, agencyStaffId: deal.agencyStaffId, contractDate: deal.contractDate?.toISOString().slice(0, 10) ?? null,
        quotaCategory: deal.quotaCategory, confirmed: false,
      }),
      // Payment plans arrive in Phase 2 (Financial); step 4 is informational until then.
      paymentPlans: [] as { id: string; name: string }[],
    };
  }

  /**
   * Create the Sold Deal. Everything in ONE transaction — the deal, the unit, the timeline entry and
   * the status history. If any part fails the whole thing rolls back, so a half-made sale cannot exist.
   *
   * Refusals are specific ("Contract Date — go to step 3"), never "Something went wrong".
   * The deal number continues the existing bookingNo sequence; no second counter is started.
   */
  async convertToSoldDeal(user: RequestUser, id: string, body: SoldDealInput & { reason?: string }) {
    const before = await this.prisma.booking.findUnique({ where: { id } });
    if (!before || before.deletedAt) throw new NotFoundException('Deal not found');
    // Deliberately NOT widened to co-sales: creating a sale stays with the deal's own salesperson,
    // its closer, or a manager (the brief: an authorised approver confirms the sale). The closer
    // ROLE keeps it too, but only on a deal in their sight (owner, 2026-12-10).
    const ownDeal = before.saleId === user.id || before.closerId === user.id || before.createdById === user.id;
    if (!ownDeal && !this.writesLikeManager(user)) {
      throw new BadRequestException("Only this deal's salesperson, its closer or a manager can convert it to a Sold Deal.");
    }
    if (!ownDeal) await this.assertDealAccess(user, before);
    // The agency the sale is credited to: one in their sight, or the deal's own - the wizard's
    // dropdown offers exactly those (soldDealContext). Direct sales clear it below.
    if (body.leadSource !== 'direct') {
      await assertMayAttach(this.prisma, await this.sight.sightFor(user), { agencyId: body.agencyId ?? undefined }, { leadId: before.leadId, agencyId: before.agencyId });
    }
    if (before.soldAt) throw new BadRequestException(`This deal was already converted on ${before.soldAt.toISOString().slice(0, 10)}`);

    // Direct sale → agency and agent are cleared, not merely hidden in the UI
    const input = clearAgencyWhenDirect({
      ...body,
      customerName: body.customerName ?? before.customerName,
      unitId: body.unitId ?? before.unitId,
      unitLabel: body.unitLabel ?? before.unit,
      sellingPrice: body.sellingPrice ?? before.sellingPrice,
      saleId: body.saleId ?? before.saleId,
      closerId: body.closerId ?? before.closerId,
    });

    const missing = missingForSoldDeal(input);
    if (missing.length) throw new BadRequestException(conversionError(missing));

    // the agent must belong to the chosen agency — checked here, not by filtering the dropdown
    if (input.agencyStaffId) {
      const staff = await this.prisma.agencyStaff.findUnique({ where: { id: input.agencyStaffId }, select: { id: true, agencyId: true } });
      if (!staff) throw new BadRequestException('That agent no longer exists');
      const mismatch = agentMismatch(input.agencyId ?? null, staff);
      if (mismatch) throw new BadRequestException(mismatch);
    }

    // a unit held by another deal is blocked on the server
    const unit = input.unitId
      ? await this.prisma.unit.findUnique({ where: { id: input.unitId }, select: { id: true, status: true, bookingId: true, room: true } })
      : null;
    if (input.unitId && !unit) throw new BadRequestException('That unit no longer exists');
    const blocked = unitBlockedBy(unit, id);
    if (blocked) throw new BadRequestException(blocked);

    const wonStage = await this.prisma.dealStage.findFirst({ where: { isWon: true, isActive: true }, orderBy: { sortOrder: 'asc' } });
    const stage = wonStage?.key ?? 'completed';
    const now = new Date();

    const deal = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.booking.update({
        where: { id },
        data: {
          status: stage,
          funnelStage: stage,
          subStatus: null, // the merged stage is behind it now
          reportStatus: reportStatusForStage(stage) ?? undefined,
          stageChangedAt: now,
          soldAt: now,
          customerName: input.customerName ?? undefined,
          unitId: input.unitId ?? null,
          // Kept in step with `unitId` so the deal's unit LIST and its sold unit cannot disagree.
          // `unitId` is the single unit the deal was sold as and is written only here; `unitIds`
          // is what the deal is for, and a sold unit missing from it would make the Leads dialog
          // show no unit on a deal that plainly has one.
          unitIds: input.unitId ? [input.unitId] : before.unitIds ?? [],
          // The count follows the list here as it does on every other save. A deal that picked
          // two rooms and was sold as one said "2 units" beside a one-unit list.
          unitCount: unitCountFor(input.unitId ? [input.unitId] : before.unitIds ?? [], before.unitCount),
          unit: unit?.room ?? input.unitLabel ?? undefined,
          sellingPrice: input.sellingPrice ?? undefined,
          saleId: input.saleId ?? undefined,
          closerId: input.closerId ?? undefined,
          agencyId: input.agencyId ?? null,
          agencyStaffId: input.agencyStaffId ?? null,
          quotaCategory: input.quotaCategory ?? undefined,
          contractDate: input.contractDate ? new Date(input.contractDate) : undefined,
          contractNo: input.contractNo?.trim() || null,
          specialRequest: input.specialRequest?.trim() || null,
          contractFileUrl: input.contractFileUrl?.trim() || null,
        },
      });

      // the unit becomes Sold — no existing path does this from /deals (CODE_AUDIT H3)
      if (input.unitId) {
        await tx.unit.update({ where: { id: input.unitId }, data: { status: 'sold', bookingId: id } });
      }

      await tx.leadStatusHistory.create({
        data: {
          bookingId: id, leadId: before.leadId,
          oldStage: before.status, oldSubStatus: before.subStatus,
          newStage: stage, newSubStatus: null,
          reason: body.reason?.trim() || 'Converted to Sold Deal',
          changedById: user.id,
        },
      });

      await tx.dealTimeline.create({
        data: {
          entity: 'deal', entityId: id, type: 'status_changed',
          message: `Sold Deal created — ${updated.bookingNo}`,
          meta: {
            unit: unit?.room ?? input.unitLabel ?? null,
            sellingPrice: input.sellingPrice ?? null,
            quotaCategory: input.quotaCategory ?? null,
            leadSource: input.leadSource ?? null,
          } as never,
          actorId: user.id,
        },
      });

      if (before.leadId) {
        await tx.customerLead.updateMany({ where: { id: before.leadId, primaryType: { not: 'customer' } }, data: { primaryType: 'customer' } });
      }
      return updated;
    });

    void this.audit.log(user.id, 'update', 'deal', id, {
      changes: ['soldDeal'],
      before: { stage: before.status, subStatus: before.subStatus, unitId: before.unitId },
      after: { stage, unitId: input.unitId ?? null, contractNo: input.contractNo ?? null },
      remark: `Converted to Sold Deal ${deal.bookingNo}`,
    });
    // The deal now lists exactly the unit it was sold as. Anything else it was holding is no
    // longer its to hold: a deal in Holding with A-1204 and A-1205, sold as A-1204, used to leave
    // A-1205 reserved against a deal that did not list it - off the market with nothing on any
    // screen to say why. The sold unit itself is `sold`, which a release never touches.
    await this.syncUnitHold(id).catch((e) =>
      this.logger.warn(`syncUnitHold(${id}) after conversion failed: ${(e as Error).message}`),
    );
    this.realtime.emitChange('deals', { id });
    this.realtime.emitChange('units');

    // Phase 3 — a sold deal starts its commission entries. Only what is already stated on the deal
    // (the agency rate) is created, in `calculated`; nothing advances on its own and nothing here
    // can fail the conversion, which has already been committed above.
    await this.commission.onDealSold(id, user).catch((e) =>
      this.logger.warn(`commission entries not created for ${id}: ${(e as Error).message}`),
    );
    return { id: deal.id, bookingNo: deal.bookingNo, status: deal.status, soldAt: deal.soldAt };
  }

  // ── ลากเปลี่ยน stage ────────────────────────────────────────────────────
  /**
   * Move a deal to another stage.
   *
   * Phase 1: dropping a card on the merged Holding / Reservation column cannot infer which of the
   * two it is, so the sub status must be supplied — the board opens the Change Status modal and
   * asks. Guessing is exactly how the two get mixed up and the conversion figures stop meaning
   * anything. Old values ('holding' / 'reserve') are still accepted and translated.
   */
  async moveStage(user: RequestUser, id: string, stage: string, reason?: string, subStatus?: string) {
    // a bookmarked or mobile-app call may still send the retired keys
    const wanted = normaliseStageFilter(stage)!;
    stage = wanted.stage;
    if (!subStatus && wanted.subStatus) subStatus = wanted.subStatus;

    const target = await this.prisma.dealStage.findUnique({ where: { key: stage } });
    if (!target) throw new BadRequestException(`Unknown stage "${stage}"`);
    if (needsSubStatus(stage) && !isSubStatus(subStatus)) {
      throw new BadRequestException('Choose Holding or Reservation for this deal');
    }
    const before = await this.prisma.booking.findUnique({ where: { id } });
    if (!before || before.deletedAt) throw new NotFoundException('Deal not found'); // ดีลที่ลบแล้วห้ามย้าย
    await this.assertDealAccess(user, before);
    if (before.status === stage && (!needsSubStatus(stage) || before.subStatus === subStatus)) return before;

    const lostReason = reason?.trim() || null;
    // a lost deal must say why — enforced here, not only in the dialog
    if (target.isLost && !lostReason) throw new BadRequestException('Please give the reason this deal was lost');
    // Kanban → Follow-up/Report Status (reverse of the lead → deal sync), via the canonical mapping.
    const nextSub = needsSubStatus(stage) ? (subStatus as string) : null;
    const rs = reportStatusForStage(stage, nextSub);
    const updated = await this.prisma.booking.update({
      where: { id },
      data: {
        status: stage,
        funnelStage: stage,
        subStatus: nextSub,
        stageChangedAt: new Date(),
        // Keep the deal's own reportStatus consistent with the new stage so the deal drawer shows it
        // (and a later save can't map a stale status back). Only when the stage maps to a report status.
        ...(rs ? { reportStatus: rs } : {}),
        // เก็บเหตุผลตอนแพ้; ออกจาก lost แล้วล้างทิ้ง
        lostReason: target.isLost ? lostReason : null,
      },
    });
    // Also reflect the new stage on the linked customer/lead so its side panel matches the board.
    if (before.leadId && rs) {
      await this.prisma.customerLead.updateMany({
        where: { id: before.leadId, reportStatus: { not: rs } },
        data: { reportStatus: rs },
      }).catch(() => null);
    }
    // Won deal → promote the linked lead to "customer" (drives the Customer Repeat button for returning buyers).
    if (before.leadId && target.isWon) {
      await this.prisma.customerLead.updateMany({
        where: { id: before.leadId, primaryType: { not: 'customer' } },
        data: { primaryType: 'customer' },
      }).catch(() => null);
    }

    // The stage is what decides whether this deal holds its units, so every move re-asks.
    // Reaching Holding / Reservation takes the rooms off the market; falling back out of it, or
    // being marked lost, gives them back. A unit already sold is never released - see holdPlan.
    await this.syncUnitHold(id).catch((e) =>
      this.logger.warn(`syncUnitHold(${id}) after stage move failed: ${(e as Error).message}`),
    );

    // Phase 1 — status-change history. Insert only; a past row is never updated.
    await this.prisma.leadStatusHistory.create({
      data: {
        bookingId: id,
        leadId: before.leadId,
        oldStage: before.status,
        oldSubStatus: before.subStatus,
        newStage: stage,
        newSubStatus: nextSub,
        reason: lostReason,
        changedById: user.id,
      },
    }).catch(() => null);

    // สเปกข้อ 28 — ทุกการเปลี่ยน stage ต้องบันทึกไว้ตรวจย้อนหลัง
    void this.audit.log(user.id, 'update', 'deal', id, {
      changes: ['stage'],
      before: { stage: before.status },
      after: { stage, ...(target.isLost && lostReason ? { lostReason } : {}) },
      remark: `Moved stage: ${before.status} → ${stage}` + (target.isLost && lostReason ? ` (reason: ${lostReason})` : ''),
    });
    this.realtime.emitChange('deals', { id });

    // แจ้งเตือนเมื่อดีลเข้า stage ปิด (won/lost) — ส่ง in-app ให้เจ้าของดีลเท่านั้น
    // (เจ้าของ = sale/closer ของดีลนั้น ไม่ใช่ broadcast หาสตาฟทั้งteam)
    if (target.isWon || target.isLost) {
      const owners = [...new Set([before.saleId, before.closerId].filter((x) => x && x !== user.id))] as string[];
      const name = before.customerName || before.dealName || before.bookingNo || 'deal';
      const title = target.isWon ? `🎉 Deal won: ${name}` : `❌ Deal lost: ${name}`;
      const body = `Moved to stage "${target.label}" by ${user.name ?? 'team'}`;
      for (const uid of owners) {
        void this.notify.createInAppFor('deal_won_lost', uid, title, body, 'deal_stage', '/deals').catch(() => {});
      }
    }
    return updated;
  }

  // ── Deal detail + timeline ──────────────────────────────────────────────
  async detail(user: RequestUser, id: string) {
    const d = await this.prisma.booking.findUnique({ where: { id } });
    if (!d || d.deletedAt) throw new NotFoundException('Deal not found');
    await this.assertDealAccess(user, d);

    const userIds = [d.saleId, d.closerId, d.createdById, d.deletedById].filter(Boolean) as string[];
    const seenTasks = await seenBy(this.prisma, user.id);
    const [stage, users, agency, tasks, logs, lead] = await Promise.all([
      this.prisma.dealStage.findUnique({ where: { key: d.status } }),
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
      d.agencyId ? this.prisma.agency.findUnique({ where: { id: d.agencyId }, select: { id: true, name: true, code: true } }) : null,
      // งานที่ผูกกับดีลนี้ (รวม Next Follow-up ที่ระบบสร้างให้)
      this.prisma.task.findMany({ where: { dealId: id, AND: [seenTasks] }, orderBy: { dueDate: 'asc' } }),
      // timeline = audit log ของดีล (สร้าง/ย้าย stage/แก้ไข/ลบ)
      this.prisma.auditLog.findMany({
        where: { entity: 'deal', entityId: id },
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: { user: { select: { id: true, name: true } } },
      }),
      // ลูกค้าที่ผูกไว้ (leadId) — โชว์ชื่อ/เบอร์/ประวัติติดต่อล่าสุด
      d.leadId
        ? this.prisma.customerLead.findUnique({
            where: { id: d.leadId },
            select: { id: true, name: true, firstName: true, lastName: true, phone: true, mobile: true, email: true,
              primaryType: true, status: true, source: true, tags: true, ownerIds: true, closerIds: true,
              languageTag: true, nationality: true, qualBudget: true,
              lastContactedAt: true, nextFollowUpAt: true, createdAt: true,
              leadType: true, onlineChannel: true, dataSource: true },
          })
        : null,
    ]);
    // เฟส 2 — Timeline เดียว: กิจกรรมของ Lead มารวมกับของ Deal
    const leadActs = d.leadId ? await this.leadActivity(d.leadId) : [];
    // Sales/Closer reassignments on the linked lead → show in the shared timeline (before → after, names)
    const leadReassigns = d.leadId
      ? await this.prisma.auditLog.findMany({
          where: { entity: 'customer_lead', entityId: d.leadId, action: 'assign' },
          orderBy: { createdAt: 'desc' }, take: 30,
          include: { user: { select: { name: true } } },
        }).catch(() => [] as any[])
      : [];
    const leadRecords = d.leadId ? await this.leadRecordsGrouped(d.leadId) : null;

    // The last report (owner, 2026-10-26) — what was said the last time somebody saw this customer,
    // without leaving the card to hunt for it. Visits on THIS deal, plus visits on its customer;
    // `pickLastReport` prefers the former and refuses to call an empty arrival a report.
    const reportVisits = await this.prisma.officeVisit.findMany({
      where: {
        deletedAt: null,
        OR: [{ bookingId: id }, ...(d.leadId ? [{ leadId: d.leadId }] : [])],
      },
      orderBy: { visitAt: 'desc' },
      take: 50,
      select: {
        id: true, visitNo: true, visitAt: true, bookingId: true, leadId: true, visitType: true,
        purpose: true, note: true, result: true, feedback: true, problemHelp: true,
        nextAction: true, nextVisitDate: true, nextPlanStatus: true, discussionTopics: true,
        photos: true, createdById: true, saleId: true, saleIds: true, status: true,
      },
    }).catch(() => [] as never[]);
    const picked = pickLastReport(reportVisits, id);
    const reporterIds = picked.report
      ? ([picked.report.createdById, picked.report.saleId].filter(Boolean) as string[])
      : [];
    const reporters = reporterIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: reporterIds } }, select: { id: true, name: true } })
      : [];
    const rName = new Map(reporters.map((u) => [u.id, u.name]));

    const uName = new Map(users.map((u) => [u.id, u.name]));

    return {
      deal: {
        ...d,
        value: (d.sellingPrice ?? 0) - (d.discount ?? 0),
        stageLabel: stage?.label ?? d.status,
        saleName: d.saleId ? uName.get(d.saleId) ?? null : null,
        closerName: d.closerId ? uName.get(d.closerId) ?? null : null,
        agency,
      },
      lead, // ลูกค้าที่ผูกไว้ (null ถ้ายังไม่ผูก)
      // The last thing anybody wrote after seeing this customer, plus how many visits nobody wrote
      // up at all — the second number is why a deal can look quiet when it was not.
      lastReport: picked.report
        ? {
            ...picked.report,
            onThisDeal: picked.report.bookingId === id,
            byName: (picked.report.createdById ? rName.get(picked.report.createdById) : null)
              ?? (picked.report.saleId ? rName.get(picked.report.saleId) : null)
              ?? null,
          }
        : null,
      unreportedVisits: picked.unreportedVisits,
      lastReportBasis: LAST_REPORT_BASIS,
      tasks,
      timeline: [
        ...logs.map((l) => ({
          id: l.id, source: 'deal' as const, kind: l.action, label: l.action,
          at: l.createdAt, by: l.user?.name ?? null,
          detail: (l.metadata ?? null) as Record<string, unknown> | null,
          summary: null as string | null, status: null as string | null,
        })),
        ...leadActs.map((a) => ({
          id: a.id, source: a.source, kind: a.kind, label: a.label,
          at: a.at, by: null as string | null, detail: null as Record<string, unknown> | null,
          summary: a.summary, status: a.status,
        })),
        ...leadReassigns.map((l) => {
          const m = (l.metadata ?? {}) as { sales?: string; closer?: string };
          const parts = [m.sales ? `Sales: ${m.sales}` : '', m.closer ? `Closer: ${m.closer}` : ''].filter(Boolean).join(' · ');
          return {
            id: 'ra-' + l.id, source: 'lead' as const, kind: 'reassign', label: 'Reassigned',
            at: l.createdAt, by: l.user?.name ?? null, detail: null as Record<string, unknown> | null,
            summary: parts, status: null as string | null,
          };
        }),
      ].sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime()),
      // นับกิจกรรมของ lead แยกตามชนิด (ให้ deal เห็นว่ามี task/doc/quotation ค้างมาจาก lead)
      leadActivityCount: leadActs.reduce((m: Record<string, number>, a) => {
        m[a.kind] = (m[a.kind] ?? 0) + 1; return m;
      }, {}),
      leadRecords, // Tasks/Notes/Documents/Appointments ที่แชร์จาก lead
      // what the sellers wrote and everything that changed, in words: the top of the deal dialog
      activity: await loadDealActivity(this.prisma, d, seenTasks, stage),
      // Where the customer stands (journey.rules.ts) and where they came from (lead-source.rules.ts).
      journey: (await loadJourneys(this.prisma, [d], () => lead?.leadType, new Date()).catch(() => new Map())).get(d.id) ?? null,
      leadSource: leadSourceOf(lead, !respondIoHidden()),
    };
  }

  // ── แก้ไขข้อมูลดีล (objection, next follow-up, commission ฯลฯ) ──────────────
  async update(user: RequestUser, id: string, dto: Record<string, unknown>) {
    const before = await this.prisma.booking.findUnique({ where: { id } });
    if (!before || before.deletedAt) throw new NotFoundException('Deal not found');
    // One rule, defined once (assertDealAccess): manager, the deal's sale/closer/creator, OR anyone
    // assigned to the linked lead. The inline copy that used to live here omitted that last clause,
    // so a co-sale could OPEN a deal (detail() uses the full rule) and then be refused on save.
    await this.assertDealAccess(user, before);

    // Budget is a range now (owner, 2026-09-29). The dialog only offers the ranges; the API holds to the
    // same list, so nothing else can put free text back. Blank clears it.
    if (dto.budget != null && String(dto.budget).trim() !== '' && !isBudgetBand(String(dto.budget).trim())) {
      throw new BadRequestException(`Budget must be one of: ${BUDGET_BANDS.join(', ')}`);
    }

    const num = (v: unknown) => (v === '' || v == null ? null : Number(v));
    const str = (v: unknown) => (v == null ? null : String(v).trim() || null);
    const data: Record<string, unknown> = {};
    const changes: string[] = [];
    const set = (k: string, v: unknown) => {
      if (dto[k] === undefined) return;
      data[k] = v;
      // Arrays compare by value, not by reference: `labels` and `interestedProjects` used to count
      // as changed on every save because two arrays are never `!==`-equal, which put a field nobody
      // touched into the audit log and the realtime event.
      const prev = (before as any)[k];
      const same = Array.isArray(prev) && Array.isArray(v)
        ? prev.length === v.length && prev.every((x, i) => x === (v as unknown[])[i])
        : prev === v;
      if (!same) changes.push(k);
    };
    set('dealName', str(dto.dealName));
    set('quotaCategory', str(dto.quotaCategory)); // CRM 360 Demand — Thai Quota / Thai Company / Sap-Ing-Sith / Lease-hold / Foreign Quota
    set('reportStatus', str(dto.reportStatus)); // Follow-up / Report Status ที่ Sales เลือก
    // Auto-move the card to the matching Kanban bucket when Follow-up/Report Status changes
    if (dto.reportStatus !== undefined) {
      const stage = RS_TO_STAGE[str(dto.reportStatus) ?? ''];
      if (stage && stage !== before.status) {
        data.status = stage;
        data.stageChangedAt = new Date();
        if (!changes.includes('status')) changes.push('status');
      }
    }
    set('objection', str(dto.objection));
    // The journey step only a person can say (journey.rules.ts); anything else is refused, blank clears.
    if (dto.journeyStatus !== undefined) set('journeyStatus', parseJourneyManual(str(dto.journeyStatus)));
    set('probabilityNote', str(dto.probabilityNote));
    set('customerPhone', str(dto.customerPhone));
    set('closerId', str(dto.closerId));
    set('leadId', str(dto.leadId)); // ผูก/ยกเลิกผูกลูกค้า
    set('agencyStaffId', str(dto.agencyStaffId)); // เอเจนต์ผู้แนะนำ (จ่ายค่าคอม)
    set('agentName', str(dto.agentName));
    set('agentPhone', str(dto.agentPhone)); // Agency Salesperson contact
    set('probability', num(dto.probability));
    set('commissionPct', num(dto.commissionPct));
    set('cashback', num(dto.cashback));
    set('cashBonus', num(dto.cashBonus));
    // A2 — switching a deal between sale and rental changes which total it lands in, so it goes
    // through `set` like every other field and is therefore named in the audit log.
    if (dto.dealType !== undefined) set('dealType', dealTypeOf({ dealType: str(dto.dealType) }));
    set('rentMonthly', num(dto.rentMonthly));
    set('rentMonths', dto.rentMonths === undefined ? undefined
      : dto.rentMonths == null || dto.rentMonths === '' ? null
        : Math.max(1, Math.floor(Number(dto.rentMonths) || 0)) || null);
    // Which units this deal is for. Validated against the SAME rule Convert to Sold Deal uses, so
    // a unit cannot be pickable here and refused there; the refusal names the unit rather than
    // failing the whole save with a generic message.
    if (dto.unitIds !== undefined) {
      const picked = normaliseUnitIds(dto.unitIds);
      // Only what this save ADDS is asked about. The dialog sends the whole list every time, and a
      // unit picked last week that another deal has since taken must not stop a note being edited
      // today - see `addedPicks`.
      const added = addedPicks(picked, before.unitIds);
      if (added.length) {
        const units = await this.prisma.unit.findMany({
          where: { id: { in: added } }, select: { id: true, status: true, bookingId: true, room: true },
        });
        const missing = added.filter((pid) => !units.some((u) => u.id === pid));
        if (missing.length) throw new BadRequestException(`${missing.length} of the chosen units no longer exist`);
        const refused = refusedPicks(units, id);
        if (refused.length) {
          const name = (uid: string) => units.find((u) => u.id === uid)?.room ?? uid;
          throw new BadRequestException(refused.map((r) => `${name(r.unitId)}: ${r.reason}`).join('; '));
        }
      }
      set('unitIds', picked);
    }
    // The count follows the picked list once there is one (owner's call), so the number and the
    // list cannot disagree in a report. With nothing picked it stays whatever was typed - every
    // deal that predates this has a count and no units, and must not silently become 1.
    {
      const picked = dto.unitIds !== undefined ? normaliseUnitIds(dto.unitIds) : (before.unitIds ?? []);
      const typed = dto.unitCount === undefined ? before.unitCount : Number(dto.unitCount);
      const next = unitCountFor(picked, typed);
      if (next !== before.unitCount) set('unitCount', next);
    }
    // Tags go through the shared vocabulary on the way in, so "Walk-in" typed as "walk in " is
    // stored as the one canonical spelling and the same tag cannot land twice in two cases.
    if (dto.labels !== undefined) {
      set('labels', this.tags
        ? await this.tags.canonicaliseFor('deal', dto.labels)
        : (Array.isArray(dto.labels) ? dto.labels.map(String) : []));
    }
    if (dto.interestedProjects !== undefined) set('interestedProjects', Array.isArray(dto.interestedProjects) ? dto.interestedProjects.map(String) : []);
    if (dto.nextFollowUpAt !== undefined) {
      const at = dto.nextFollowUpAt ? new Date(dto.nextFollowUpAt as string) : null;
      // A follow-up moved to another time may not be in the past (owner, 2026-12-09, 53.jpg). One left
      // as it was is not asked again: the dialog sends it back on every save, overdue or not.
      if (!sameMinute(at, before.nextFollowUpAt)) {
        const why = nextFollowUpProblem(at);
        if (why) throw new BadRequestException(why);
      }
      set('nextFollowUpAt', at);
    }
    // โอน/เปลี่ยนผู้รับผิดชอบ (เซลส์) และย้าย agency — เฉพาะ manager+ (เป็นการโอนกรรมสิทธิ์ดีล)
    // The closer role keeps this on a deal in their sight (asserted at the top of this method).
    if (this.writesLikeManager(user)) {
      set('saleId', str(dto.saleId));
      set('agencyId', str(dto.agencyId));
    }
    // Being on a deal puts its customer and agency in your sight, so a non-manager may attach only a
    // customer or an agency already in theirs (owner, 2026-12-10; deal-sight.ts `assertMayAttach`).
    // Adding a person (closer, seller) stays open: that is how the owner gives somebody a deal.
    if (changes.includes('leadId') || changes.includes('agencyId')) {
      await assertMayAttach(
        this.prisma, await this.sight.sightFor(user),
        {
          leadId: changes.includes('leadId') ? (data.leadId as string | null) : undefined,
          agencyId: changes.includes('agencyId') ? (data.agencyId as string | null) : undefined,
        },
        { leadId: before.leadId, agencyId: before.agencyId },
      );
    }
    // Commission PR 2: moving the deal to another agency re-fills the rate from the new agency — but only
    // while the rate is still the one the system filled in (or empty). A rate typed by hand is kept.
    if (changes.includes('agencyId') && this.rates) {
      const p = await this.rates.prefillForAgency(data.agencyId as string | null).catch(() => null);
      data.commissionPctPrefill = p?.ratePct ?? null;
      data.commissionPctPrefillSource = p?.source ?? null;
      const stillFilledIn = before.commissionPct == null || before.commissionPct === before.commissionPctPrefill;
      if (stillFilledIn && !changes.includes('commissionPct') && (before.commissionPct ?? null) !== (p?.ratePct ?? null)) {
        data.commissionPct = p?.ratePct ?? null;
        changes.push('commissionPct');
      }
    }

    // Nationality + Language live on the linked customer (edited here in the deal dialog). Write them
    // straight to the CustomerLead — independently of the deal-column changes above, so a nationality/
    // language-only edit still persists (and shows on the customer's Overview).
    if (before.leadId && (dto.nationality !== undefined || dto.languageTag !== undefined || dto.budget !== undefined)) {
      const leadData: Record<string, unknown> = {};
      if (dto.nationality !== undefined) leadData.nationality = str(dto.nationality);
      if (dto.languageTag !== undefined) leadData.languageTag = str(dto.languageTag);
      if (dto.budget !== undefined) leadData.qualBudget = str(dto.budget);
      if (Object.keys(leadData).length) {
        await this.prisma.customerLead.update({ where: { id: before.leadId }, data: leadData }).catch(() => {});
      }
    }

    if (!changes.length) return this.detail(user, id);

    const updated = await this.prisma.booking.update({ where: { id }, data });

    // DEAL-PHONE-SYNC: push a non-empty customer-phone edit back to the linked customer, keeping the two
    // in sync. A blank does NOT wipe the customer's saved number (last non-empty edit wins).
    if (changes.includes('customerPhone') && updated.leadId && updated.customerPhone) {
      await this.prisma.customerLead.update({ where: { id: updated.leadId }, data: { phone: updated.customerPhone } }).catch(() => {});
    }

    // Commission PR 3: the Cash Bonus is its own line to the agency — a Draft line follows the deal
    if (changes.includes('cashBonus')) {
      await this.commission.syncCashBonus(id, user).catch((e) =>
        this.logger.warn(`cash bonus sync failed for ${id}: ${(e as Error).message}`),
      );
    }

    // The units this deal picked may now need holding or releasing: when the list changed, AND
    // when the stage did. This save moves the stage too - choosing a Follow-up / Report Status
    // drops the card into the matching column a few lines up - and the first version looked only
    // at the list, so a deal sent to Holding from this dialog held nothing.
    if (changes.includes('unitIds') || changes.includes('status')) {
      await this.syncUnitHold(id).catch((e) =>
        this.logger.warn(`syncUnitHold(${id}) failed: ${(e as Error).message}`),
      );
    }

    // Next Follow-up → สร้าง/อัปเดต Task อัตโนมัติ (สเปกข้อ 8)
    if (changes.includes('nextFollowUpAt')) {
      await this.syncFollowUpTask(user, updated).catch((e) =>
        this.logger.warn(`syncFollowUpTask(${id}) failed: ${(e as Error).message}`),
      );
    }
    // A new seller on an online deal: its 3-day follow-up starts (online-follow-up.rules.ts)
    if (changes.includes('saleId') && updated.saleId) {
      await this.startOnlinePlans(user, [id]).catch((e) => this.logger.warn(`online follow-up plan of ${id} failed: ${(e as Error).message}`));
    }

    void this.audit.log(user.id, 'update', 'deal', id, {
      changes,
      before: Object.fromEntries(changes.map((k) => [k, (before as any)[k]])),
      after: Object.fromEntries(changes.map((k) => [k, (data as any)[k]])),
    });
    this.realtime.emitChange('deals', { id });
    return this.detail(user, id);
  }

  /**
   * The units this deal can choose from, for the picker in the Leads dialog.
   *
   * The project comes from the deal unless one is named: a deal records the project it is for,
   * and a deal interested in several (`interestedProjects`) has to be asked which, because a
   * holding is for one unit in one project.
   */
  async unitOptions(user: RequestUser, id: string, project?: string) {
    const deal = await this.prisma.booking.findUnique({ where: { id } });
    if (!deal || deal.deletedAt) throw new NotFoundException('Deal not found');
    await this.assertDealAccess(user, deal);
    const want = (project ?? '').trim() || deal.projectName || (deal.interestedProjects ?? [])[0] || '';
    // No project means no list, and the caller is told which projects it could ask about rather
    // than being handed an empty array that reads as "this project has no units".
    const UNIT = { id: true, project: true, room: true, building: true, floor: true, roomType: true, size: true, status: true, priceTC: true, bookingId: true } as const;
    // The deal's own list, whatever project each unit is in and whatever has become of it. The
    // list below is "what this deal MAY take" for one project; on its own it cannot show a pick
    // in another project, or one another deal has since taken - and the picker stored only what
    // it could show, so those picks were dropped on the next save, or could never be removed.
    const pickedIds = deal.unitIds ?? [];
    const pickedRows = pickedIds.length
      ? await this.prisma.unit.findMany({ where: { id: { in: pickedIds } }, select: UNIT })
      : [];
    const picked = pickedIds.map((uid) => {
      const u = pickedRows.find((r) => r.id === uid);
      return u
        ? { ...u, state: pickState(u, id) }
        : { id: uid, room: '', project: null, status: 'gone', state: pickState(null, id) };
    });
    if (!want) return { project: null, projects: deal.interestedProjects ?? [], units: [], picked };
    const units = await this.prisma.unit.findMany({
      where: pickableUnitWhere(want, id),
      select: UNIT,
      orderBy: [{ building: 'asc' }, { floor: 'asc' }, { room: 'asc' }], take: 1000,
    });
    const projects = [...new Set([deal.projectName, ...(deal.interestedProjects ?? [])].filter(Boolean))] as string[];
    return { project: want, projects, units, picked };
  }

  /**
   * Take or release the exclusive hold on the units this deal picked. The work is in
   * UnitHoldService, which every other service that moves a deal's stage calls too; this is the
   * name the paths inside this file use.
   */
  async syncUnitHold(dealId: string) {
    return this.unitHolds().sync(dealId);
  }

  /**
   * ผูก Next Follow-up ของดีลกับ Task 1 ใบ (ต่อดีล)
   * - เจ้าของงาน = Employee ของ sale (ถ้าไม่มี ใช้ของผู้แก้ไข) — ถ้าไม่มี Employee เลย ข้าม
   * - ล้างวันนัด → cancel Task ที่ค้าง
   */
  // Public so that handing a deal to another seller can move its reminder too — see
  // departed-deals.service.ts. Changing the seller without this leaves the follow-up task on the
  // person who left.
  async syncFollowUpTask(user: RequestUser, deal: { id: string; nextFollowUpAt: Date | null; saleId: string | null; agencyId: string | null; customerName: string | null; bookingNo: string | null }) {
    const existing = await this.prisma.task.findFirst({
      where: { dealId: deal.id, type: 'auto', status: { notIn: ['done', 'cancelled'] } },
      orderBy: { createdAt: 'desc' },
    });

    if (!deal.nextFollowUpAt) {
      if (existing) await this.prisma.task.update({ where: { id: existing.id }, data: { status: 'cancelled', reason: 'Cancelled deal follow-up' } });
      return;
    }

    // หา Employee เจ้าของงาน: sale ก่อน แล้วค่อยผู้แก้ไข. One `findFirst` over both, with no order, gave
    // the task to whichever row the database returned first - often the person saving, not the
    // deal's seller (owner, 2026-12-09, 53.jpg). Both are read and the seller is chosen.
    const ownerUserIds = [deal.saleId, user.id].filter(Boolean) as string[];
    const emp = followUpOwner(ownerUserIds, ownerUserIds.length
      ? await this.prisma.employee.findMany({ where: { userId: { in: ownerUserIds } }, select: { id: true, userId: true } })
      : []);
    if (!emp) return; // ไม่มี Employee ผูก → สร้าง Task ไม่ได้ (ดีลยังบันทึกวันนัดไว้ปกติ)

    const title = `Follow up deal: ${deal.customerName || deal.bookingNo || 'no name'}`;
    if (existing) {
      await this.prisma.task.update({
        where: { id: existing.id },
        // The Bangkok day and time of the follow-up (follow-up-task-when.rules.ts). A new follow-up
        // day starts the task again: the lateness the nightly roll-over carried belonged to the old
        // date (task-overdue.rules.ts, owner 2026-12-01); a new moment can ring again.
        data: { title, assignedToId: emp.id, assigneeIds: [emp.id], ...followUpTaskMoment(existing, deal.nextFollowUpAt) },
      });
    } else {
      await this.prisma.task.create({
        data: {
          title, type: 'auto', tag: 'followup', status: 'pending',
          ...followUpTaskWhen(deal.nextFollowUpAt), assignedToId: emp.id, assigneeIds: [emp.id],
          agencyId: deal.agencyId, customerName: deal.customerName, dealId: deal.id,
          createdById: user.id,
        },
      });
    }
  }

  /**
   * An online deal given a seller starts its 3-day follow-up (owner, 2026-12-09, 53.jpg;
   * online-follow-up.rules.ts): day 1 is today, the Next follow-up moves to it, and the one follow-up
   * task of the deal moves with it - to the new seller. Any other deal is left as it is. Public: the
   * customer page and Online Sale give sellers through CustomerLeadService.
   */
  async startOnlinePlans(user: RequestUser, dealIds: string[], opts: { sellerMustOwnCustomer?: boolean } = {}) {
    const started = await startPlans(this.prisma, this.audit, user.id, dealIds, opts);
    for (const d of started) {
      await this.syncFollowUpTask(user, d).catch((e) => this.logger.warn(`syncFollowUpTask(${d.id}) for the online plan failed: ${(e as Error).message}`));
      this.realtime.emitChange('deals', { id: d.id });
    }
    return started.map((d) => d.id);
  }

  /** A deal this person may work on, by the deal's own rule (`assertDealAccess`), for the services beside this one. */
  async dealToWorkOn(user: RequestUser, id: string) {
    const d = await this.prisma.booking.findUnique({ where: { id } });
    if (!d || d.deletedAt) throw new NotFoundException('Deal not found');
    await this.assertDealAccess(user, d);
    return d;
  }

  /**
   * Raise a task from the deal dialog (owner, 2026-11-17).
   *
   * Until now a deal could only ever have ONE task, and only by a side effect: typing a date into
   * Next Follow-up made `syncFollowUpTask` create, move or cancel a single auto task. There was no
   * way to add a second one, to give it to somebody else, or to write what it is actually for.
   *
   * It lives here rather than on `POST /tasks` because of the rule in task-origin.rules.ts: a
   * request body may name a lead, a deposit or an onboarding, never a deal — "a client that could
   * name a workflow instance could attach a task to somebody else's workflow". So the deal flow
   * checks access to the deal first, then hands `dealId` to the task service as a server-set
   * origin. The task service keeps its own rules about who may be assigned work.
   *
   * `type` is forced to `manual`. `syncFollowUpTask` looks for `type: 'auto'` when it moves or
   * cancels the follow-up reminder, so a hand-made task that called itself `auto` would be
   * silently rewritten — or cancelled — the next time somebody edited the follow-up date.
   */
  async createTask(user: RequestUser, dealId: string, dto: CreateTaskDto) {
    if (!this.taskSvc) throw new BadRequestException('Tasks are not available');
    const d = await this.prisma.booking.findUnique({ where: { id: dealId } });
    if (!d || d.deletedAt) throw new NotFoundException('Deal not found');
    await this.assertDealAccess(user, d);

    const created = await this.taskSvc.create(
      user,
      {
        ...dto,
        type: 'manual' as CreateTaskDto['type'],
        // Filled from the deal, not trusted from the body: these are what make the task findable
        // from the customer and the agency as well as from the deal.
        customerLeadId: d.leadId ?? undefined,
        agencyId: d.agencyId ?? undefined,
        customerName: dto.customerName ?? d.customerName ?? undefined,
      },
      { dealId },
    );
    // A recurring request answers `{ created: n }` instead of one task, so the audit entry says
    // which of the two happened rather than logging `undefined` for half of them.
    await this.audit.log(user.id, 'update', 'deal', dealId, 'id' in created
      ? { action: 'add_task', taskId: created.id, title: created.title }
      : { action: 'add_task', created: created.created });
    return created;
  }

  /**
   * Deleted deal — soft delete เท่านั้น (manager ขึ้นไป)
   * แถวยังอยู่ในฐานเพื่อตรวจย้อนหลังได้ว่าใครลบและลบอะไรไป แต่ไม่ขึ้น board/report
   */
  async remove(user: RequestUser, id: string, reason?: string) {
    const before = await this.prisma.booking.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('Deal not found');
    if (before.deletedAt) return { ok: true, alreadyDeleted: true };
    // D5 — manager/admin OR the card's creator may remove it.
    const isAdmin = ['manager', 'super_admin', 'admin'].includes(user.role);
    if (!isAdmin && before.createdById !== user.id) {
      throw new ForbiddenException('Only a manager or the card creator can remove this deal.');
    }
    await this.prisma.booking.update({
      where: { id },
      data: { deletedAt: new Date(), deletedById: user.id },
    });
    // A deleted deal holds nothing. Without this a soft-deleted card keeps a room off the
    // available list with no screen anywhere showing why it is unavailable.
    await this.syncUnitHold(id).catch((e) =>
      this.logger.warn(`syncUnitHold(${id}) after delete failed: ${(e as Error).message}`),
    );
    // Deleted dealแล้ว → ยกเลิก follow-up task ที่ค้าง ไม่งั้นเหลือ task เตือนดีลที่ไม่มีอยู่แล้ว
    await this.prisma.task
      .updateMany({
        where: { dealId: id, status: { notIn: ['done', 'cancelled'] } },
        data: { status: 'cancelled', reason: 'Deal deleted' },
      })
      .catch(() => {});
    void this.audit.log(user.id, 'delete', 'deal', id, {
      before: {
        stage: before.status, bookingNo: before.bookingNo,
        customerName: before.customerName, value: (before.sellingPrice ?? 0) - (before.discount ?? 0),
      },
      remark: reason ? `Deleted deal: ${reason}` : 'Deleted deal',
    });
    this.realtime.emitChange('deals', { id });
    return { ok: true };
  }
}
