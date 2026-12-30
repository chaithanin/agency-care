import { Injectable, Logger, NotFoundException, ForbiddenException, BadRequestException, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { RS_TO_STAGE, subStatusForReportStatus } from '../common/report-status-stage';
import { isDayString } from '../common/day-range';
import { AuditService } from '../audit/audit.service';
import { WorkflowService } from '../automation/automation.service';
import { NotificationService } from '../notification/notification.service';
import { missingAgencyProfile } from '../agency/agency-profile.util';
import { introducesNewAgency } from '../agency/agency-from-visit.rules';
import { answersChangedType, applyTypeRules, isVisitType, missingFieldsError, type VisitType } from './visit-fields.rules';
import { normaliseNextPlanStatus } from './next-plan.rules';
import { ambiguityMessage, dealToSync, syncAuditNote } from './deal-sync.rules';
import { UnitHoldService } from '../deals/unit-hold.service';
import { CheckedFollowUp, FollowUpOf, SellerFollowUpService } from '../seller-follow-up/seller-follow-up.service';
import { mayOpenOfficeVisit } from './office-visit-access';
import { OFFICE_VISIT_MAX_PHOTOS, cleanAttachedPhoto } from './visit-photos.rules';
import { dayText, timeText, visitFollowUpStep } from './visit-follow-up.rules';
import { activityScope, closerFor } from './activity-scope';
import { RequestUser } from '../common/current-user.decorator';
import { CustomerSightService, NOT_YOUR_CUSTOMER } from '../common/customer-sight';
import { sightService } from '../common/sight-ids';
import { assertCanSeeDeal, assertInternal, seesEveryDeal, visibleDealWhere } from '../common/deal-visibility';
import {
  OLD_CUSTOMER_PURPOSE_KEYS, PURCHASE_STATUS_LABEL, interestedOnly, isOldCustomerVisit, oldCustomerPatch, purchaseStatusOf,
  purchasedDealWhere, purchasedUnitLabel, reportComplete as reportIsComplete, reportMissing, searchWords,
  CustomerAnchor, MANGO_UNIT_MARK, MangoRef, MangoSaleForUnit, PurchasedUnitView, anchorIsEmpty, anchorOf, anchorPrefilter,
  customerFirst, isAnchorCustomer, mangoKeyOf, mangoNotOnADeal, mangoRefOfUnitNo, mangoSaleVisible, mangoUnitNo, mangoUnitView,
  mangoWordWhere, purchasedUnitWrite, roomSplit, storedMangoUnitView,
} from './old-customer.rules';
import { buildCandidateIndex, resolveSeller } from '../deals/seller-link.rules';

export type { PurchasedUnitView } from './old-customer.rules';

/** The deal fields a purchased unit is read from - the picker and the report use the same ones. */
const PURCHASED_DEAL_SELECT = {
  id: true, bookingNo: true, leadId: true, customerName: true, customerPhone: true,
  projectId: true, projectName: true, building: true, floor: true, unit: true, roomType: true,
  unitId: true, unitIds: true, status: true, subStatus: true, soldAt: true, deletedAt: true,
  interestedProjects: true,
} as const;

type PurchasedDealRow = {
  id: string; bookingNo: string; leadId: string | null; customerName: string | null; customerPhone: string | null;
  projectId: string | null; projectName: string | null; building: string | null; floor: string | null;
  unit: string | null; roomType: string | null; unitId: string | null; unitIds: string[];
  status: string; subStatus: string | null; soldAt: Date | null; deletedAt: Date | null;
  interestedProjects?: string[] | null;
};

/** The Mango fields a purchased unit is read from (`MangoSaleForUnit`). */
const MANGO_UNIT_SELECT = {
  maincode: true, docno: true, bookNumber: true, contractNumber: true, projectName: true, unitCode: true, room: true,
  building: true, roomType: true, customerName: true, saleName: true, bookDate: true, contractDate: true, transferDate: true,
  cancelled: true,
} as const;

/** The visit's customer as the form knows them: the lead it is filed under, the name and phone typed. */
type VisitCustomer = { leadId?: unknown; name?: unknown; phone?: unknown };

/** How many units the picker lists. The visit's customer's own come first, so they are never cut. */
const PURCHASED_UNIT_LIMIT = 50;

const ADMIN_ROLES = ['manager', 'super_admin', 'admin'];

/** `customerName` is required in the database; a visit without a customer stores this. */
const NO_CUSTOMER_NAME = 'Walk-in customer';

export const VISIT_PURPOSES = ['walk_in', 'appointment', 'payment', 'document', 'inspection', 'other'] as const;
// 'showroom' (Love It Showroom) and 'agency' (the agency's office) joined on 2026-12-30 - see
// visit-place.rules.ts. 'branch' is no longer offered; the visits that have it keep it.
export const VISIT_LOCATIONS = ['office', 'project', 'branch', 'showroom', 'agency'] as const;

/**
 * The visit's salespeople's names, ONE PER ID, in the same order as `saleIds` (2026-11-18).
 *
 * It used to drop any id it could not resolve (a deleted login), so the names stopped lining up
 * with the ids - and three screens pair them by position: the office-visit edit form, the reports
 * tab and the CRM 360 page. One unresolved id shifted every later name onto the wrong person, and
 * with staff faces that showed the wrong FACE. An id that resolves to nobody now says so.
 */
export function alignedSaleNames(r: { saleIds?: unknown; saleId?: string | null }, names: Map<string, string>): string[] {
  const ids: string[] = Array.isArray(r.saleIds) && r.saleIds.length ? (r.saleIds as string[]) : (r.saleId ? [r.saleId] : []);
  return ids.map((id) => names.get(id) ?? 'Unknown user');
}

@Injectable()
export class OfficeVisitService {
  private readonly logger = new Logger(OfficeVisitService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly audit: AuditService,
    private readonly wf: WorkflowService,
    private readonly notify: NotificationService,
    // Recording a visit can move the customer's deal to another stage (below). Optional so the
    // bare unit tests need not supply it.
    @Optional() private readonly unitHold?: UnitHoldService,
    // last, for the same tests; not @Optional(), so Nest refuses to start without it
    private readonly followUps?: SellerFollowUpService,
  ) {}

  /**
   * When a visit sets the lead's Follow-up/Report Status, move ITS Kanban card to the matching
   * bucket — the one deal the visit was about, not every deal the customer has.
   *
   * This used to be one `updateMany` keyed on the lead, so a visit about one unit dragged the
   * other unit's deal to the same stage, and nothing on either card said why. A customer buying two
   * units is ordinary here. `dealToSync` decides, and an ambiguous case is reported rather than
   * guessed; the move is written to the deal's audit log so a card that moved on its own says what
   * moved it.
   *
   * Returns the message to put on the visit when it could not tell, or null.
   */
  private async moveLinkedDealByReportStatus(
    leadId: string | null,
    reportStatus: unknown,
    visit?: { id: string; visitNo?: string | null; bookingId?: string | null },
    userId?: string,
  ): Promise<string | null> {
    if (!leadId || !reportStatus) return null;
    const stage = RS_TO_STAGE[String(reportStatus)];
    if (!stage) return null;
    // the merged stage carries its sub status, so the board pill and every report stay right
    const sub = subStatusForReportStatus(String(reportStatus));

    const leadDeals = await this.db.booking.findMany({
      where: { leadId, deletedAt: null },
      select: { id: true, status: true },
    }).catch(() => [] as { id: string; status: string }[]);

    const target = dealToSync(visit?.bookingId, leadDeals.map((d) => d.id));
    if (target.kind === 'none') return null;
    if (target.kind === 'ambiguous') {
      this.logger.warn(
        `Office visit ${visit?.visitNo ?? visit?.id ?? '(unknown)'}: lead ${leadId} has `
        + `${target.dealIds.length} deals and the visit names none — no card moved`,
      );
      return ambiguityMessage(target.dealIds.length);
    }

    const before = leadDeals.find((d) => d.id === target.dealId);
    const res = await this.db.booking.updateMany({
      where: { id: target.dealId, deletedAt: null },
      data: { status: stage, funnelStage: stage, subStatus: sub, stageChangedAt: new Date() },
    }).catch(() => null);
    if (!res || res.count === 0) return null;

    // The card moved, so what it holds may have to move with it.
    await this.unitHold?.syncQuietly(target.dealId, 'office visit');
    this.realtime.emitChange('deals');
    if (before?.status !== stage) {
      // `update`, not a new action type: the audit action list is a closed union of seven and the
      // deal timeline already renders `update`. The note carries what actually happened.
      await this.audit.log(userId, 'update', 'deal', target.dealId, {
        from: before?.status ?? null,
        to: stage,
        note: syncAuditNote(visit?.visitNo, String(reportStatus)),
        officeVisitId: visit?.id ?? null,
      }).catch(() => undefined);
    }
    return null;
  }

  private async genVisitNo(): Promise<string> {
    const d = new Date();
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const prefix = `OV-${ymd}-`;
    const count = await this.db.officeVisit.count({ where: { visitNo: { startsWith: prefix } } });
    return `${prefix}${String(count + 1).padStart(3, '0')}`;
  }

  // resolve ชื่อ agency + sale ให้ชุด record (ไม่มี FK จึง query แยก)
  // Entry-type tokens live in the `purpose` string alongside the actual purposes; exclude them.
  // `direct_call` — Direct Customer → Call (Gallery Appointments): a caller who came to meet us.
  private static readonly ENTRY_KEYS = ['old_customer', 'agency_appointment', 'agency_no_appointment', 'new_agency', 'online', 'direct_call', 'walk_in', 'repeat_customer', 'agency_brings', 'agency'];

  /**
   * A visit's report is COMPLETE only when the salesperson has filled all mandatory report fields:
   * ≥1 Purpose of Visit + Discussion Topics + Result. (Interested Project/Quota + Next Appointment
   * are optional.) Status is derived from this — not from which button was clicked — so Agency Support
   * can save a header-only assignment (→ pending) without being blocked, and a full report auto-completes.
   *
   * An old customer's visit (2026-12-03) needs a purpose from its own list and the Visit Report, and
   * no separate Result — see `reportComplete` in old-customer.rules.ts.
   */
  private reportComplete(v: {
    purpose?: string | null; customerKind?: string | null; customerPurposes?: unknown; note?: string | null; result?: string | null;
  }): boolean {
    return reportIsComplete(v, OfficeVisitService.ENTRY_KEYS);
  }

  /** Won and lost stage keys, for deciding which deals are a unit the customer bought. */
  private async wonLostKeys(): Promise<{ won: string[]; lost: string[] }> {
    const stages = await this.db.dealStage.findMany({ select: { key: true, isWon: true, isLost: true } })
      .catch(() => [] as { key: string; isWon: boolean; isLost: boolean }[]);
    return { won: stages.filter((s) => s.isWon).map((s) => s.key), lost: stages.filter((s) => s.isLost).map((s) => s.key) };
  }

  /**
   * Deals as purchased units: project, unit and property type, read the way the deal page reads them.
   *
   * The project a deal was entered against is `projectId`; `projectName` holds only a typed "Other"
   * project (the Closed Deals list learned this on 2026-11-26). The unit is the deal's own `unit`
   * text, else the rooms of the units it is linked to; the property type is the deal's room type,
   * else the linked unit's.
   */
  private async purchasedUnitViews(deals: PurchasedDealRow[]): Promise<PurchasedUnitView[]> {
    if (!deals.length) return [];
    const projectIds = [...new Set(deals.map((d) => d.projectId).filter(Boolean) as string[])];
    const unitIds = [...new Set(deals.flatMap((d) => [d.unitId, ...(d.unitIds ?? [])]).filter(Boolean) as string[])];
    const leadIds = [...new Set(deals.filter((d) => !d.customerName || !d.customerPhone).map((d) => d.leadId).filter(Boolean) as string[])];
    const [projects, units, leads, keys] = await Promise.all([
      projectIds.length ? this.db.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }).catch(() => []) : [],
      unitIds.length ? this.db.unit.findMany({ where: { id: { in: unitIds } }, select: { id: true, project: true, room: true, roomType: true } }).catch(() => []) : [],
      leadIds.length ? this.db.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, name: true, phone: true, mobile: true } }).catch(() => []) : [],
      this.wonLostKeys(),
    ]);
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const unitOf = new Map(units.map((u) => [u.id, u]));
    const leadOf = new Map(leads.map((l) => [l.id, l]));
    const won = new Set(keys.won);
    const lost = new Set(keys.lost);
    return deals.map((d) => {
      const linked = [d.unitId, ...(d.unitIds ?? [])].filter(Boolean).map((id) => unitOf.get(id as string)).filter(Boolean) as typeof units;
      const firstUnit = linked[0];
      const lead = d.leadId ? leadOf.get(d.leadId) : undefined;
      const project = d.projectName || (d.projectId ? projectName.get(d.projectId) ?? null : null) || firstUnit?.project || null;
      const view = {
        bookingId: d.id,
        bookingNo: d.bookingNo,
        leadId: d.leadId,
        customerName: d.customerName || lead?.name || null,
        customerPhone: d.customerPhone || lead?.mobile || lead?.phone || null,
        projectName: project,
        interestedProjects: project ? [] : interestedOnly(d.interestedProjects),
        unit: d.unit || [...new Set(linked.map((u) => u.room))].join(', ') || null,
        building: d.building,
        floor: d.floor,
        propertyType: d.roomType || firstUnit?.roomType || null,
        purchaseStatus: purchaseStatusOf(d, won, lost),
        purchaseStatusLabel: null as string | null,
        dealDeleted: !!d.deletedAt,
        source: 'deal' as const,
      };
      view.purchaseStatusLabel = view.purchaseStatus ? PURCHASE_STATUS_LABEL[view.purchaseStatus] : null;
      return { ...view, label: purchasedUnitLabel(view) };
    });
  }

  /**
   * The units this customer bought, for the Old Customer section of the form (2026-12-03).
   *
   * Searched by customer name, phone, project, unit or contract number - every word must match
   * somewhere, so "Harmonia 1203" narrows rather than widens. Agency accounts get nothing.
   *
   * Whose units (2026-12-10, see "Whose units" in old-customer.rules):
   *  - management: every purchased unit, deals and Mango sales alike.
   *  - anybody else: the deals they may see (`common/deal-visibility`, the deal board's rule), their
   *    own Mango sales, AND every unit of the visit's customer - the lead the visit names, the same
   *    person's other lead records, and deals or Mango sales under the same phone or exact name. The
   *    person at the office desk is rarely the seller on the deal, and that was an empty list.
   *
   * With no search, the visit's customer's units are listed; with no customer either, the most recent
   * deals. The customer's units come first and are fetched apart from the search, so they cannot be
   * pushed out of the list by other customers' more recent deals.
   *
   * Holding is not offered: a unit kept aside for a customer who has not paid is not a purchase
   * (`purchaseStatusOf`), and the helper text under the picker says so.
   */
  async purchasedUnits(user: RequestUser, q?: string, leadId?: string, name?: string, phone?: string): Promise<PurchasedUnitView[]> {
    assertInternal(user, 'Purchased units');
    const keys = await this.wonLostKeys();
    const purchased = purchasedDealWhere(keys.won, keys.lost);
    const everyDeal = seesEveryDeal(user);
    const anchor = await this.customerAnchor({ leadId, name, phone });
    const words = searchWords(q);
    const wordAnd: Record<string, unknown>[] = [];
    for (const w of words) wordAnd.push({ OR: await this.purchasedUnitWordOr(w) });
    // the deals the board shows them (owner, 2026-12-10: deals/deal-sight.ts) - read only for a search
    const searching = !!words.length || anchorIsEmpty(anchor);
    const dealsInSight = searching ? await visibleDealWhere(this.db, user) : null;

    const [customerDeals, searched] = await Promise.all([
      this.customerDeals(anchor, [purchased, ...wordAnd], 100),
      // with a customer and no words the list is that customer's - nobody else's recent deals
      searching
        ? this.db.booking.findMany({
          where: { AND: [purchased, ...(dealsInSight ? [dealsInSight] : []), ...wordAnd] } as never,
          select: PURCHASED_DEAL_SELECT,
          orderBy: { updatedAt: 'desc' },
          take: PURCHASED_UNIT_LIMIT,
        }) as Promise<PurchasedDealRow[]>
        : Promise.resolve([] as PurchasedDealRow[]),
    ]);
    const seen = new Set<string>();
    const deals = [...customerDeals, ...searched].filter((d) => !seen.has(d.id) && !!seen.add(d.id));
    const dealViews = await this.purchasedUnitViews(deals);

    const mango = await this.mangoSalesFor(user, everyDeal, anchor, words);
    const mangoViews = mangoNotOnADeal(mango, dealViews).map(mangoUnitView);

    const isCustomer = (v: PurchasedUnitView) => (v.source === 'mango'
      ? isAnchorCustomer({ name: v.customerName }, anchor, true)
      : isAnchorCustomer({ leadId: v.leadId, name: v.customerName, phones: [v.customerPhone] }, anchor, !v.leadId));
    return customerFirst([...dealViews, ...mangoViews], isCustomer, PURCHASED_UNIT_LIMIT);
  }

  /**
   * The visit's customer, as the picker recognises them (`anchorOf`): the lead the visit names, the
   * name and phone typed on the form, and the other lead records of the same person - same phone, or
   * same exact name with no other phone. Duplicate lead records are common; this is why a customer
   * whose deal sits under their second record still finds it.
   */
  private async customerAnchor(c: VisitCustomer): Promise<CustomerAnchor> {
    const people: { name?: unknown; phones?: unknown[] }[] = [{ name: c.name, phones: [c.phone] }];
    const leadId = typeof c.leadId === 'string' ? c.leadId.trim() : '';
    if (leadId) {
      const lead = await this.db.customerLead.findFirst({
        where: { id: leadId }, select: { id: true, name: true, phone: true, mobile: true },
      }).catch(() => null);
      if (lead) people.push({ name: lead.name, phones: [lead.phone, lead.mobile] });
    }
    const leadIds = leadId ? [leadId] : [];
    const anchor = anchorOf(people, leadIds);
    const pre = anchorPrefilter(anchor);
    const or = [
      ...pre.nameWords.map((w) => ({ name: { contains: w, mode: 'insensitive' } })),
      ...pre.phoneTails.flatMap((t) => [{ phone: { contains: t } }, { mobile: { contains: t } }]),
    ];
    if (!or.length) return anchor;
    const leads = await this.db.customerLead.findMany({
      where: { OR: or } as never, select: { id: true, name: true, phone: true, mobile: true }, take: 500,
    }).catch(() => [] as { id: string; name: string; phone: string | null; mobile: string | null }[]);
    const same = leads.filter((l) => isAnchorCustomer({ name: l.name, phones: [l.phone, l.mobile] }, anchor, true));
    return { ...anchor, leadIds: [...new Set([...anchor.leadIds, ...same.map((l) => l.id)])] };
  }

  /**
   * The customer's deals that pass `where`: filed under one of their leads, or with no lead and their
   * phone or exact name. The database is asked loosely (`anchorPrefilter`), the match is made here.
   */
  private async customerDeals(anchor: CustomerAnchor, where: Record<string, unknown>[], take: number): Promise<PurchasedDealRow[]> {
    if (anchorIsEmpty(anchor)) return [];
    const pre = anchorPrefilter(anchor);
    const or = [
      ...(anchor.leadIds.length ? [{ leadId: { in: anchor.leadIds } }] : []),
      ...pre.nameWords.map((w) => ({ customerName: { contains: w, mode: 'insensitive' } })),
      ...pre.phoneTails.map((t) => ({ customerPhone: { contains: t } })),
    ];
    if (!or.length) return [];
    const rows = await this.db.booking.findMany({
      where: { AND: [...where, { OR: or }] } as never,
      select: PURCHASED_DEAL_SELECT,
      orderBy: { updatedAt: 'desc' },
      take,
    }) as PurchasedDealRow[];
    return rows.filter((d) => isAnchorCustomer({ leadId: d.leadId, name: d.customerName, phones: [d.customerPhone] }, anchor, !d.leadId));
  }

  /**
   * Sales Mango has that are not cancelled: the visit's customer's (by exact name), and those the
   * search words find - all of them for management, only the person's own sales for anybody else.
   */
  private async mangoSalesFor(
    user: RequestUser, everyDeal: boolean, anchor: CustomerAnchor, words: { word: string }[],
  ): Promise<MangoSaleForUnit[]> {
    const wordWhere = words.map(mangoWordWhere);
    const nameWords = anchorPrefilter(anchor).nameWords;
    const find = (and: Record<string, unknown>[]) => this.db.mangoSale.findMany({
      where: { cancelled: false, AND: and } as never, select: MANGO_UNIT_SELECT, orderBy: { bookDate: 'desc' }, take: 100,
    }).catch(() => [] as MangoSaleForUnit[]) as Promise<MangoSaleForUnit[]>;
    const [customers, searched] = await Promise.all([
      nameWords.length
        ? find([...wordWhere, { OR: nameWords.map((w) => ({ customerName: { contains: w, mode: 'insensitive' } })) }])
        : Promise.resolve([] as MangoSaleForUnit[]),
      words.length ? find(wordWhere) : Promise.resolve([] as MangoSaleForUnit[]),
    ]);
    const sellerOf = !everyDeal && searched.length ? await this.mangoSellerResolver() : null;
    const seen = new Set<string>();
    return [...customers, ...searched].filter((r) => {
      const k = mangoKeyOf(r);
      if (seen.has(k)) return false;
      seen.add(k);
      return mangoSaleVisible(r, anchor, { everyDeal, userId: user.id, sellerId: sellerOf ? sellerOf(r.saleName) : null });
    });
  }

  /** Who sold a Mango sale, the way imported sales are credited: an administrator's mapping first. */
  private async mangoSellerResolver(): Promise<(name: string | null) => string | null> {
    const [users, links] = await Promise.all([
      this.db.user.findMany({ where: { isActive: true }, select: { id: true, name: true } }).catch(() => [] as { id: string; name: string }[]),
      this.db.sellerNameLink.findMany().catch(() => [] as { key: string; userId: string | null; ignored: boolean }[]),
    ]);
    const index = buildCandidateIndex(users);
    const map = new Map(links.map((l) => [l.key, { key: l.key, userId: l.userId, ignored: l.ignored }]));
    return (name) => resolveSeller(name, index, map).userId;
  }

  /**
   * Where one search word may match a purchased unit: the deal, its customer, its project, its rooms.
   * "B320" is also read as building B, room 320 - the unit master keeps them apart, so the whole word
   * matched no unit there.
   */
  private async purchasedUnitWordOr(w: { word: string; digits: string | null }): Promise<Record<string, unknown>[]> {
    const t = w.word;
    const split = roomSplit(t);
    const or: Record<string, unknown>[] = [
      { customerName: { contains: t, mode: 'insensitive' } },
      { dealName: { contains: t, mode: 'insensitive' } },
      { bookingNo: { contains: t, mode: 'insensitive' } },
      { contractNo: { contains: t, mode: 'insensitive' } },
      { projectName: { contains: t, mode: 'insensitive' } },
      { unit: { contains: t, mode: 'insensitive' } },
      { building: { contains: t, mode: 'insensitive' } },
      { roomType: { contains: t, mode: 'insensitive' } },
      { customerPhone: { contains: t } },
      ...(w.digits ? [{ customerPhone: { contains: w.digits } }] : []),
    ];
    // a one-letter word matches most of every table and the deal's own fields cover it anyway
    if (t.length < 2) return or;
    const phone = [t, ...(w.digits ? [w.digits] : [])];
    const [leads, projects, units] = await Promise.all([
      this.db.customerLead.findMany({
        where: { OR: [{ name: { contains: t, mode: 'insensitive' } }, ...phone.flatMap((p) => [{ phone: { contains: p } }, { mobile: { contains: p } }])] },
        select: { id: true }, take: 500,
      }).catch(() => [] as { id: string }[]),
      this.db.project.findMany({
        where: { OR: [{ name: { contains: t, mode: 'insensitive' } }, { nameTh: { contains: t, mode: 'insensitive' } }] },
        select: { id: true }, take: 50,
      }).catch(() => [] as { id: string }[]),
      this.db.unit.findMany({
        where: { OR: [
          { room: { contains: t, mode: 'insensitive' } },
          ...(split ? [{ building: { equals: split.building, mode: 'insensitive' }, room: { contains: split.room } }] : []),
        ] } as never,
        select: { id: true }, take: 200,
      }).catch(() => [] as { id: string }[]),
    ]);
    if (split) or.push({ building: { equals: split.building, mode: 'insensitive' }, unit: { contains: split.room } });
    if (leads.length) or.push({ leadId: { in: leads.map((l) => l.id) } });
    if (projects.length) or.push({ projectId: { in: projects.map((p) => p.id) } });
    if (units.length) {
      const ids = units.map((u) => u.id);
      or.push({ unitId: { in: ids } }, { unitIds: { hasSome: ids } });
    }
    return or;
  }

  /**
   * The deal an old customer's visit is being linked to: one the person can see (the same rule as
   * the picker - their own deals, or the visit's customer's), and a unit that was actually bought or
   * reserved. Its customer is the visit's customer from then on - the unit names whose visit this was.
   */
  private async purchasedDealToLink(user: RequestUser, bookingId: string, customer: VisitCustomer): Promise<{ id: string; leadId: string | null }> {
    // agency accounts first: the customer rule below must never reopen what this closes
    assertInternal(user, 'This deal');
    try {
      await assertCanSeeDeal(this.db, user, bookingId);
    } catch (e) {
      if (!(e instanceof ForbiddenException) || !(await this.isCustomersDeal(bookingId, customer))) throw e;
    }
    const deal = await this.db.booking.findFirst({
      where: { id: bookingId, deletedAt: null },
      select: { id: true, leadId: true, status: true, subStatus: true, soldAt: true },
    });
    if (!deal) throw new NotFoundException('That deal no longer exists.');
    const keys = await this.wonLostKeys();
    if (!purchaseStatusOf(deal, new Set(keys.won), new Set(keys.lost))) {
      throw new BadRequestException('That deal is not a purchased or reserved unit, so it cannot be the customer\'s purchased unit.');
    }
    return { id: deal.id, leadId: deal.leadId };
  }

  /** Is this deal one of the visit's customer's - the picker's rule, asked about one deal? */
  private async isCustomersDeal(bookingId: string, customer: VisitCustomer): Promise<boolean> {
    const anchor = await this.customerAnchor(customer);
    if (anchorIsEmpty(anchor)) return false;
    const deal = await this.db.booking.findFirst({
      where: { id: bookingId, deletedAt: null }, select: { leadId: true, customerName: true, customerPhone: true },
    }).catch(() => null);
    return !!deal && isAnchorCustomer({ leadId: deal.leadId, name: deal.customerName, phones: [deal.customerPhone] }, anchor, !deal.leadId);
  }

  /**
   * The Mango sale an old customer's visit is being given as its unit: still in Mango, not cancelled,
   * and one the person may see in the picker (management, their own sale, or the visit's customer's).
   */
  private async mangoSaleToLink(user: RequestUser, ref: MangoRef, customer: VisitCustomer): Promise<MangoSaleForUnit> {
    assertInternal(user, 'This sale');
    const row = await this.db.mangoSale.findUnique({
      where: { maincode_docno: { maincode: ref.maincode, docno: ref.docno } }, select: MANGO_UNIT_SELECT,
    }).catch(() => null) as MangoSaleForUnit | null;
    if (!row) throw new NotFoundException('That sale is no longer in Mango.');
    if (row.cancelled) throw new BadRequestException('That sale was cancelled in Mango, so it cannot be the customer\'s purchased unit.');
    const everyDeal = seesEveryDeal(user);
    const anchor = everyDeal ? anchorOf([]) : await this.customerAnchor(customer);
    const sellerId = everyDeal ? null : (await this.mangoSellerResolver())(row.saleName);
    if (!mangoSaleVisible(row, anchor, { everyDeal, userId: user.id, sellerId })) {
      throw new ForbiddenException('This Mango sale is not this visit\'s customer\'s, nor one of your sales.');
    }
    return row;
  }

  /**
   * The purchased unit of each old-customer visit that names one, keyed by visit id: the deal in
   * `bookingId`, or the Mango sale whose key the visit's Unit carries (`mangoUnitNo`).
   */
  private async purchasedUnitsForVisits(rows: any[]): Promise<Map<string, PurchasedUnitView>> {
    const own = rows.filter((r) => r.bookingId && isOldCustomerVisit(r));
    const fromMango = rows
      .filter((r) => !r.bookingId && isOldCustomerVisit(r))
      .map((r) => ({ r, ref: mangoRefOfUnitNo(r.unitNo) }))
      .filter((x): x is { r: any; ref: MangoRef } => !!x.ref);
    if (!own.length && !fromMango.length) return new Map();
    const [deals, sales] = await Promise.all([
      own.length ? this.db.booking.findMany({
        where: { id: { in: [...new Set(own.map((r) => r.bookingId as string))] } },
        select: PURCHASED_DEAL_SELECT,
      }).catch(() => [] as PurchasedDealRow[]) : [],
      fromMango.length ? this.db.mangoSale.findMany({
        where: { OR: fromMango.map((x) => ({ maincode: x.ref.maincode, docno: x.ref.docno })) },
        select: MANGO_UNIT_SELECT,
      }).catch(() => [] as MangoSaleForUnit[]) : [],
    ]);
    const views = new Map((await this.purchasedUnitViews(deals as PurchasedDealRow[])).map((v) => [v.bookingId, v]));
    const out = new Map(own.filter((r) => views.has(r.bookingId)).map((r) => [r.id as string, views.get(r.bookingId)!]));
    const sale = new Map((sales as MangoSaleForUnit[]).map((s) => [mangoKeyOf(s), s]));
    for (const { r, ref } of fromMango) {
      const s = sale.get(mangoKeyOf(ref));
      // a sale that has since left Mango is still the unit the visit was about - shown as stored
      out.set(r.id as string, s ? mangoUnitView(s) : storedMangoUnitView(String(r.unitNo), ref));
    }
    return out;
  }

  private sightSvc?: CustomerSightService;
  private get sight(): CustomerSightService {
    return (this.sightSvc ??= sightService(this.db));
  }

  /**
   * Edit-history log for one office visit (create + each update), newest first — shown in the dialog.
   *
   * For whoever may open the visit (owner, 2026-12-10): the people on it and the roles and positions
   * that open every visit, or someone whose sight holds the visit's customer — or, for an agency
   * visit naming no customer, its agency. It used to answer for any visit id, for anybody.
   */
  async history(id: string, user?: RequestUser) {
    if (user) {
      const row = await this.db.officeVisit.findUnique({
        where: { id }, select: { createdById: true, saleId: true, saleIds: true, leadId: true, agencyId: true },
      });
      if (!row) throw new NotFoundException('Office visit not found');
      if (!mayOpenOfficeVisit({ userId: user.id, role: String(user.role ?? '') }, row)) {
        const emp = await this.db.employee.findFirst({ where: { userId: user.id }, select: { position: true } }).catch(() => null);
        const opens = mayOpenOfficeVisit({ userId: user.id, role: String(user.role ?? ''), position: emp?.position }, row)
          || (row.leadId ? await this.sight.canSeeLead(user, row.leadId) : !!row.agencyId && await this.sight.canSeeAgency(user, row.agencyId));
        if (!opens) throw new ForbiddenException(NOT_YOUR_CUSTOMER);
      }
    }
    const logs = await this.db.auditLog.findMany({
      where: { entity: 'office_visit', entityId: id },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }).catch(() => [] as { userId: string | null; action: string; metadata: unknown; createdAt: Date }[]);
    const uids = [...new Set(logs.map((l) => l.userId).filter(Boolean))] as string[];
    const users = uids.length ? await this.db.user.findMany({ where: { id: { in: uids } }, select: { id: true, name: true } }) : [];
    const uName = new Map(users.map((u) => [u.id, u.name]));
    return logs.map((l) => ({
      at: l.createdAt.toISOString(),
      action: l.action,
      by: l.userId ? uName.get(l.userId) ?? 'Unknown' : 'System',
      changes: ((l.metadata as { changes?: string[] } | null)?.changes) ?? [],
    }));
  }

  /**
   * The deal each visit belongs to (owner, 2026-10-29: "closer report link to this deal").
   *
   * A visit names its deal in `bookingId` when somebody linked it. Most do not, so the customer's
   * own deals are the fallback — through `dealToSync`, the SAME rule that decides which card a
   * visit moves. One definition of "the deal this visit was about": a link that pointed somewhere
   * the status sync would not have moved would be worse than no link, because the two would
   * disagree and the reader could not tell which was lying.
   *
   * An ambiguous customer (two live deals, visit names neither) gets no link, deliberately. The
   * report says so rather than picking one.
   */
  private async dealsForVisits(rows: any[]) {
    const named = [...new Set(rows.map((r) => r.bookingId).filter(Boolean) as string[])];
    const leadIds = [...new Set(rows.filter((r) => !r.bookingId && r.leadId).map((r) => r.leadId) as string[])];

    const [namedDeals, leadDeals] = await Promise.all([
      named.length
        ? this.db.booking.findMany({
          where: { id: { in: named } },
          select: { id: true, bookingNo: true, unit: true, closerId: true, leadId: true },
        }).catch(() => [])
        : [],
      leadIds.length
        ? this.db.booking.findMany({
          where: { leadId: { in: leadIds }, deletedAt: null },
          select: { id: true, bookingNo: true, unit: true, closerId: true, leadId: true },
        }).catch(() => [])
        : [],
    ]);

    const byId = new Map([...namedDeals, ...leadDeals].map((d) => [d.id, d]));
    const byLead = new Map<string, string[]>();
    for (const d of leadDeals) {
      if (!d.leadId) continue;
      byLead.set(d.leadId, [...(byLead.get(d.leadId) ?? []), d.id]);
    }

    return (r: any) => {
      const target = dealToSync(r.bookingId, r.leadId ? byLead.get(r.leadId) ?? [] : []);
      if (target.kind === 'none' || target.kind === 'ambiguous') {
        return { deal: null, ambiguous: target.kind === 'ambiguous' ? target.dealIds.length : 0 };
      }
      return { deal: byId.get(target.dealId) ?? null, named: target.kind === 'named', ambiguous: 0 };
    };
  }

  private async decorate(rows: any[]) {
    const agIds = [...new Set(rows.map((r) => r.agencyId).filter(Boolean) as string[])];
    // The deal first: its closer is one of the names that has to resolve below, and the whole
    // point of the Closer column was that it resolved nothing.
    const dealOf = await this.dealsForVisits(rows);
    const dealByRow = new Map<string, ReturnType<typeof dealOf>>(rows.map((r) => [r.id, dealOf(r)]));
    const saleIds = [...new Set([
      ...rows.map((r) => r.saleId).filter(Boolean),
      ...rows.flatMap((r) => (Array.isArray(r.saleIds) ? r.saleIds : [])).filter(Boolean),
      ...rows.map((r) => r.createdById).filter(Boolean),
      ...rows.map((r) => r.deletedById).filter(Boolean),
      ...rows.map((r) => r.closerId).filter(Boolean),
      ...rows.map((r) => dealByRow.get(r.id)?.deal?.closerId).filter(Boolean),
      ...rows.map((r) => r.followUpResponsibleId).filter(Boolean),
    ] as string[])];
    // the agent who was met - the column and the API have always held it, nothing showed it
    const staffIds = [...new Set(rows.map((r) => r.agencyStaffId).filter(Boolean) as string[])];
    const [ags, users, staff, purchased] = await Promise.all([
      agIds.length ? this.db.agency.findMany({ where: { id: { in: agIds } }, select: { id: true, name: true, code: true } }) : [],
      saleIds.length ? this.db.user.findMany({ where: { id: { in: saleIds } }, select: { id: true, name: true } }) : [],
      staffIds.length ? this.db.agencyStaff.findMany({ where: { id: { in: staffIds } }, select: { id: true, name: true, position: true } }) : [],
      this.purchasedUnitsForVisits(rows),
    ]);
    const agMap = new Map(ags.map((a) => [a.id, a]));
    const uMap = new Map(users.map((u) => [u.id, u.name]));
    const stMap = new Map(staff.map((x) => [x.id, x]));
    return rows.map((r) => {
      const link = dealByRow.get(r.id);
      const { closerId, source } = closerFor(r.closerId, link?.deal?.closerId);
      return {
        ...r,
        photos: Array.isArray(r.photos) ? r.photos : [],
        photoCount: Array.isArray(r.photos) ? r.photos.length : 0,
        agencyName: r.agencyId ? agMap.get(r.agencyId)?.name ?? null : null,
        agencyCode: r.agencyId ? agMap.get(r.agencyId)?.code ?? null : null,
        saleName: r.saleId ? uMap.get(r.saleId) ?? null : null,
        saleNames: alignedSaleNames(r, uMap),
        // The closer, and WHERE it came from. An inherited name is shown as inherited — see
        // closerFor(). `closerId` keeps meaning "the closer this visit named", untouched.
        closerName: closerId ? uMap.get(closerId) ?? null : null,
        closerSource: closerId ? source : null,
        // Which report this row belongs in — decided once, on the server, from the entry token.
        activityScope: activityScope(r.purpose),
        // Why a visit is still Pending, in words; empty once Completed (old-customer.rules reportMissing).
        pendingFor: reportMissing(r, OfficeVisitService.ENTRY_KEYS),
        // The deal this visit was about, for the link on the row. Null when the customer has
        // several and the visit names none; `dealAmbiguous` says how many, so the report can say
        // why there is no link instead of looking broken.
        dealId: link?.deal?.id ?? null,
        dealNo: link?.deal?.bookingNo ?? null,
        dealUnit: link?.deal?.unit ?? null,
        dealLinkedByVisit: !!link?.named,
        dealAmbiguous: link?.ambiguous ?? 0,
        agencyStaffName: r.agencyStaffId ? stMap.get(r.agencyStaffId)?.name ?? null : null,
        agencyStaffPosition: r.agencyStaffId ? stMap.get(r.agencyStaffId)?.position ?? null : null,
        // Old Customer report (2026-12-03): the unit they bought, and who does the follow-up
        purchasedUnit: purchased.get(r.id) ?? null,
        followUpResponsibleName: r.followUpResponsibleId ? uMap.get(r.followUpResponsibleId) ?? 'Unknown user' : null,
        createdByName: r.createdById ? uMap.get(r.createdById) ?? null : null,
        deletedByName: r.deletedById ? uMap.get(r.deletedById) ?? null : null,
      };
    });
  }

  /**
   * Phase 4 — is this stored path really one of this visit's photos? Checked before a private file
   * is served, so a path from another record cannot be guessed into view. Returns the photo entry
   * (for its name), or null.
   */
  async photoBelongsToVisit(visitId: string, path: string): Promise<{ name?: string } | null> {
    if (!path) return null;
    const visit = await this.db.officeVisit.findUnique({ where: { id: visitId }, select: { photos: true } });
    const photos = Array.isArray(visit?.photos) ? (visit!.photos as Record<string, unknown>[]) : [];
    const hit = photos.find((p) => p?.path === path || p?.url === path);
    return hit ? { name: typeof hit.name === 'string' ? hit.name : undefined } : null;
  }

  /**
   * Add one photo, already stored by `POST /visit-records/photos`, to a visit — the Visits page's
   * "Add photo" (2026-12-12). Its own write rather than the edit form's `PATCH`: that save re-derives
   * the report status and the follow-up from the whole form, which a photo must not touch.
   *
   * Who may: whoever may open and edit the visit (`mayOpenOfficeVisit`, the rule `update` asks). The
   * append is ONE statement, so two photos added at the same moment are both kept, the limit of the
   * forms holds, and the same photo sent twice is stored once.
   */
  async attachPhoto(id: string, user: RequestUser, body: unknown) {
    assertInternal(user, 'Visits');
    const clean = cleanAttachedPhoto(body);
    if ('error' in clean) throw new BadRequestException(clean.error);
    const row = await this.db.officeVisit.findUnique({
      where: { id }, select: { id: true, createdById: true, saleId: true, saleIds: true, deletedAt: true, agencyId: true },
    });
    if (!row) throw new NotFoundException('Office visit not found');
    if (row.deletedAt) throw new BadRequestException('This office visit was deleted and can no longer be edited');
    await this.assertOfficeVisitAccess(row, user.id, user.role);

    const photo = { ...clean.photo, addedAt: new Date().toISOString(), addedById: user.id };
    const asArray = `CASE WHEN jsonb_typeof("photos") = 'array' THEN "photos" ELSE '[]'::jsonb END`;
    const added = await this.db.$executeRawUnsafe(
      `UPDATE "office_visits" SET "photos" = ${asArray} || $1::jsonb, "updated_at" = now()
       WHERE "id" = $2 AND "deleted_at" IS NULL
         AND jsonb_array_length(${asArray}) < $3
         AND NOT (${asArray} @> $4::jsonb)`,
      JSON.stringify([photo]), id, OFFICE_VISIT_MAX_PHOTOS, JSON.stringify([{ path: photo.path }]),
    );
    const after = await this.db.officeVisit.findUnique({ where: { id }, select: { photos: true } });
    const photos = Array.isArray(after?.photos) ? after!.photos as Record<string, unknown>[] : [];
    if (!added) {
      // nothing written: already on the visit (fine, it is there), or the visit is full
      if (photos.some((p) => p?.path === photo.path)) return { photos, photoCount: photos.length };
      throw new BadRequestException(`A visit holds up to ${OFFICE_VISIT_MAX_PHOTOS} photos. Remove one in the visit before adding another.`);
    }
    this.realtime.emitChange('appointments', { agencyId: row.agencyId ?? undefined });
    void this.audit.log(user.id, 'update', 'office_visit', id, { changes: ['photos'], note: 'photo added', via: 'visits_page' });
    return { photos, photoCount: photos.length };
  }

  async create(userId: string, dto: any, user?: RequestUser) {
    // #5 — ถ้าผูกกับ agency ต้องมีข้อมูล agency ครบก่อน (กติกาเดียวกับ Plan/Call/LINE/Visit)
    if (dto.agencyId && process.env.AGENCY_PROFILE_REQUIRED !== 'off') {
      const ag = await this.db.agency.findUnique({ where: { id: String(dto.agencyId) } });
      const missing = ag ? missingAgencyProfile(ag as never) : [];
      // Except the New Agency visit that brought a new agency in (Add information, owner 2026-12-29:
      // "Create now, rest in onboarding"): its profile is asked for in its onboarding, and the visit
      // that introduced it belongs on its page. Only while it is still a new agency.
      if (missing.length && !introducesNewAgency(dto.visitType, ag)) {
        throw new BadRequestException({
          message: `Please complete Agency Information before creating activities — missing: ${missing.join(', ')}`,
          code: 'AGENCY_PROFILE_INCOMPLETE', agencyId: dto.agencyId, missing,
        });
      }
    }
    // Phase 4 — the fields follow the type: what this type hides is CLEARED, not just hidden by the
    // form, and what it needs is asked for by name. A visit with no type is still accepted (every
    // visit written before this phase has none) and simply keeps every field.
    const visitType: VisitType | null = isVisitType(dto.visitType) ? dto.visitType : null;
    let typed: ReturnType<typeof applyTypeRules> | null = null;
    if (visitType) {
      typed = applyTypeRules(visitType, dto);
      const problem = missingFieldsError(visitType, typed.missing);
      if (problem) throw new BadRequestException(problem);
      for (const field of Object.keys(typed.patch)) (dto as Record<string, unknown>)[field] = null;
    }

    // Old Customer report (2026-12-03): its purposes and follow-up, checked and normalised - and
    // cleared on any visit that is not a Walk-in old customer's.
    const oldCustomer = oldCustomerPatch(dto);
    if (oldCustomer.error) throw new BadRequestException(oldCustomer.error);
    Object.assign(dto, oldCustomer.patch);
    // The purchased unit: a deal this person may see, that was bought or reserved. Its customer is
    // the visit's customer, so the visit is filed under the right customer record. (Any other visit
    // keeps `bookingId` exactly as before - this is only the old-customer picker's rule.)
    // A sale only Mango has is not a deal: it is written to the visit's Unit, never to `bookingId`.
    const asker = user ?? ({ id: userId } as RequestUser);
    const customer: VisitCustomer = { leadId: dto.leadId, name: dto.customerName, phone: dto.customerPhone };
    const unitWrite = purchasedUnitWrite({ sent: dto.bookingId, sentProvided: dto.bookingId !== undefined, oldCustomer: isOldCustomerVisit(dto) });
    if (unitWrite.error) throw new BadRequestException(unitWrite.error);
    if (unitWrite.mango) dto.unitNo = mangoUnitNo(await this.mangoSaleToLink(asker, unitWrite.mango, customer));
    if (unitWrite.bookingId === null) dto.bookingId = null;
    if (dto.bookingId && isOldCustomerVisit(dto)) {
      const deal = await this.purchasedDealToLink(asker, String(dto.bookingId), customer);
      if (deal.leadId) dto.leadId = deal.leadId;
    }

    // The follow-up that finishes the report (2026-12-08): checked before anything is written.
    dto.nextVisitTime = timeText(dto.nextVisitTime);
    const finishes = this.reportComplete(dto);
    const step = this.followUps
      ? visitFollowUpStep({ completedBefore: false, completed: finishes, followUpRequired: dto.followUpRequired, time: dto.nextVisitTime, hasFollowUp: false }) : 'none';
    const followUp = step === 'required'
      ? await this.followUps!.check(await this.followUpFrom({
        id: '', agencyId: dto.agencyId, customerName: dto.customerName, nextAction: dto.nextAction, followUpResponsibleId: dto.followUpResponsibleId,
        saleIds: Array.isArray(dto.saleIds) ? dto.saleIds.map(String).filter(Boolean) : null, saleId: dto.saleId, createdById: userId,
      }), { date: dayText(dto.nextVisitDate), time: dto.nextVisitTime }, true)
      : null;

    const visitNo = await this.genVisitNo();
    // multi-assignee: saleIds (User ids). Fall back to the single saleId, then the creator.
    const rawSales: unknown[] = Array.isArray(dto.saleIds) && dto.saleIds.length ? dto.saleIds : [dto.saleId || userId];
    const saleIds: string[] = [...new Set(rawSales.map((x) => String(x)).filter(Boolean))];
    const created = await this.db.officeVisit.create({
      data: {
        visitNo,
        visitAt: dto.visitAt ? new Date(dto.visitAt) : new Date(),
        customerName: dto.customerName || NO_CUSTOMER_NAME,
        customerPhone: dto.customerPhone || null,
        leadId: dto.leadId || null,
        agencyId: dto.agencyId || null,
        saleId: saleIds[0] || null,
        saleIds,
        createdById: userId,
        purpose: dto.purpose || 'walk_in', // free string — เก็บได้หลายหัวข้อ (comma) จากลิสต์ Office
        location: VISIT_LOCATIONS.includes(dto.location) ? dto.location : 'office',
        locationDetail: dto.locationDetail || null,
        note: dto.note || null,
        result: dto.result || null,
        nextAction: dto.nextAction || null,
        problemHelp: dto.problemHelp || null,
        nextPlanStatus: normaliseNextPlanStatus(dto.nextPlanStatus),
        closerId: dto.closerId ? String(dto.closerId) : null,
        nextVisitDate: dto.nextVisitDate ? new Date(dto.nextVisitDate) : null,
        nextVisitTime: dto.nextVisitTime,
        // with a follow-up to place it becomes Completed below, once that is there
        status: finishes && !followUp ? 'completed' : 'checked_in',
        discussionTopics: Array.isArray(dto.discussionTopics) ? dto.discussionTopics.map(String) : [],
        customerKind: dto.customerKind ? String(dto.customerKind) : null,
        appointmentStatus: dto.appointmentStatus ? String(dto.appointmentStatus) : null,
        broughtCustomer: dto.broughtCustomer ? String(dto.broughtCustomer) : null,
        onlineChannel: dto.onlineChannel ? String(dto.onlineChannel) : null,
        newAgencyName: dto.newAgencyName ? String(dto.newAgencyName) : null,
        heardChannels: Array.isArray(dto.heardChannels) ? dto.heardChannels.map(String) : [],
        interestedProjects: Array.isArray(dto.interestedProjects) ? dto.interestedProjects.map(String) : [],
        interestedQuota: dto.interestedQuota ? String(dto.interestedQuota) : null,
        // ── Phase 4 — new columns (all nullable; `purpose` above is untouched) ──
        visitType,
        projectId: dto.projectId ? String(dto.projectId) : null,
        unitNo: dto.unitNo ? String(dto.unitNo) : null,
        agencyStaffId: dto.agencyStaffId ? String(dto.agencyStaffId) : null,
        feedback: dto.feedback ? String(dto.feedback) : null,
        bookingId: dto.bookingId ? String(dto.bookingId) : null,
        photos: (Array.isArray(dto.photos) ? dto.photos : []) as never,
        // ── Old Customer report — already normalised by oldCustomerPatch above ──
        customerPurposes: dto.customerPurposes as string[],
        customerPurposeOther: dto.customerPurposeOther as string | null,
        followUpRequired: dto.followUpRequired as boolean | null,
        followUpResponsibleId: dto.followUpResponsibleId as string | null,
      },
    });

    if (followUp) created.status = await this.finishWithFollowUp(created.id, followUp, userId);

    // Office Visit Type "Old Customer" → auto create/update a Lead in Lead Status, assigned to the Sales owner.
    const entryType = String(created.purpose ?? '').split(',')[0]?.trim();
    if (entryType === 'old_customer') {
      // Add Visit (it sends a type) links the customer it can recognise by PHONE and stops there: it
      // has never moved a lead to another salesperson, and a first name alone is not the same person.
      const fromAddVisit = !!visitType;
      const saleEmp = created.saleId && !fromAddVisit
        ? await this.db.employee.findFirst({ where: { userId: created.saleId }, select: { id: true } }).catch(() => null)
        : null;
      let leadId = created.leadId ?? null;
      if (!leadId) {
        // Match an EXISTING lead by phone OR name — but never CREATE one here. Sales do not register leads
        // (Agency Support does); silently creating a lead per walk-in was the source of duplicates.
        const digits = String(created.customerPhone ?? '').replace(/\D/g, '');
        const tail = digits.length >= 6 ? digits.slice(-8) : null;
        const nameNorm = String(created.customerName ?? '').trim();
        const or: Record<string, unknown>[] = [];
        if (tail) or.push({ phone: { contains: tail } }, { mobile: { contains: tail } });
        if (nameNorm && !fromAddVisit) or.push({ name: { equals: nameNorm, mode: 'insensitive' } });
        if (or.length) {
          const lead = await this.db.customerLead.findFirst({
            where: { OR: or },
            select: { id: true }, orderBy: { createdAt: 'desc' },
          }).catch(() => null);
          leadId = lead?.id ?? null;
        }
      }
      if (leadId) {
        // existing lead → (re)assign to this sales owner for follow-up
        if (saleEmp) await this.db.customerLead.update({ where: { id: leadId }, data: { ownerIds: [saleEmp.id], lastContactedAt: new Date() } }).catch(() => {});
      }
      // No match → the Office Visit is saved standalone (keeps the visitor name/phone on the record).
      if (leadId && leadId !== created.leadId) {
        await this.db.officeVisit.update({ where: { id: created.id }, data: { leadId } }).catch(() => {});
        created.leadId = leadId;
        await this.wf.addTimeline('lead', leadId, 'visit', `Old customer office visit: ${created.customerName}`, { actorId: userId }).catch(() => {});
      }
    }
    // Set when the visit could not tell which of the customer's deals it was about, so the caller
    // can say so instead of leaving the board silently unmoved.
    let dealSyncNote: string | null = null;
    // Sales รายงานสถานะลูกค้า (Follow-up/Report Status) ตอนบันทึก visit → เขียนลงที่ lead
    // ใช้ leadId ที่ผูกไว้ ถ้าไม่มีก็จับคู่จากเบอร์ (8 ตัวท้าย) — feed Deal Activity Report
    if (dto.reportStatus) {
      let leadId: string | null = created.leadId;
      if (!leadId) {
        const digits = String(dto.customerPhone ?? '').replace(/\D/g, '');
        if (digits.length >= 6) {
          const tail = digits.slice(-8);
          const lead = await this.db.customerLead.findFirst({
            where: { OR: [{ phone: { contains: tail } }, { mobile: { contains: tail } }] },
            select: { id: true }, orderBy: { createdAt: 'desc' },
          }).catch(() => null);
          leadId = lead?.id ?? null;
        }
      }
      if (leadId) {
        await this.db.customerLead.update({ where: { id: leadId }, data: { reportStatus: String(dto.reportStatus) } }).catch(() => {});
        dealSyncNote = await this.moveLinkedDealByReportStatus(leadId, dto.reportStatus, created, userId);
      }
    }

    // Convert from Lead → Customer Visit: timeline + อัปเดต last contacted (WF10)
    if (created.leadId) {
      await this.wf.addTimeline('lead', created.leadId, 'visit', `Customer Visit: ${created.customerName}`, { actorId: userId }).catch(() => {});
      await this.db.customerLead.update({ where: { id: created.leadId }, data: { lastContactedAt: new Date() } }).catch(() => {});
    }

    // Office Visit assignment → the report surfaces on each assigned salesperson's My Day
    // ("Office Visit Reports" section) while status is not yet 'completed'. No separate Task is
    // created (superseded by My Day). Notify every assignee except the creator, linking to My Day.
    if (created.status !== 'completed') {
      for (const uid of saleIds) {
        if (uid === userId) continue;
        await this.notify.createInAppFor('office_visit_assigned', uid, '🏢 Office visit assigned to you',
          `${created.customerName} — please complete your report on My Day`, 'task_assigned', '/my-day').catch(() => {});
      }
    }

    this.realtime.emitChange('appointments', { agencyId: created.agencyId ?? undefined });
    void this.audit.log(userId, 'create', 'office_visit', created.id, {
      visitNo: created.visitNo,
      purpose: created.purpose,
      agencyId: created.agencyId,
      customerName: created.customerName,
    });
    // `dealSyncNote` rides back on the row so the form can say the board was not moved and why,
    // rather than leaving somebody to notice on their own that the card did not change.
    return { ...(await this.decorate([created]))[0], dealSyncNote };
  }

  /**
   * A new visit is already written when its follow-up is placed. If placing fails, saving again would record
   * the visitor twice, so the visit stays: not finished, on My Day, and finished by its next save.
   */
  private async finishWithFollowUp(id: string, followUp: CheckedFollowUp, userId: string): Promise<string> {
    try {
      await this.followUps!.place({ ...followUp, of: { ...followUp.of, id } }, userId);
      await this.db.officeVisit.update({ where: { id }, data: { status: 'completed' } });
      return 'completed';
    } catch (e) {
      this.logger.error(`Office visit ${id}: its follow-up was not placed, so it stays open: ${(e as Error).message}`);
      return 'checked_in';
    }
  }

  async list(
    userId: string,
    role: string,
    q: {
      from?: string; to?: string; saleId?: string; agencyId?: string; purpose?: string; status?: string; search?: string; limit?: string; leadId?: string;
      // Old Customer report filters (2026-12-03)
      customerKind?: string; customerPurpose?: string; project?: string; unit?: string;
    },
    user?: RequestUser,
  ) {
    const isAdmin = ADMIN_ROLES.includes(role);
    const where: any = {};
    if (q.leadId) {
      // Customer 360 "Office Visit Reports" tab — lead-level visibility: anyone who can view the lead
      // sees ALL its visit reports regardless of who logged them (not the My-Day owner scope).
      // "Can view the lead" is now checked, not assumed (owner, 2026-12-10 — common/customer-sight.ts):
      // this read any customer's every visit report for anybody who sent its id.
      if (!isAdmin && !(await this.sight.canSeeLead(user ?? { id: userId, role }, q.leadId))) {
        throw new ForbiddenException(NOT_YOUR_CUSTOMER);
      }
      where.leadId = q.leadId;
    } else if (!isAdmin) {
      // Non-admins see only their own: primary sale, a multi-assignee sale, or the creator.
      where.OR = [{ saleId: userId }, { saleIds: { has: userId } }, { createdById: userId }];
    } else if (q.saleId) {
      where.saleId = q.saleId;
    }
    if (q.agencyId) where.agencyId = q.agencyId;
    // Type filter = Visit Type (entry token), which is the FIRST token of the stored purpose string.
    if (q.purpose) where.purpose = { startsWith: q.purpose };
    if (q.status) where.status = q.status;
    if (q.from || q.to) {
      // The BANGKOK day, deliberately — `visitAt` is a timestamp and a visit logged at 02:00 local
      // belongs to that local day, not to the UTC one before it. Kept as it was; the rest of the API
      // uses a UTC day, and reconciling the two changes reported numbers, so it is the owner's call.
      //
      // What changes here is only that the day has to be a real one. `?to=garbage` used to reach
      // Prisma as an Invalid Date and come back a bare 500, and `?to=2026-02-30` used to widen the
      // range to 2 March in silence.
      if (q.from && !isDayString(q.from)) throw new BadRequestException('from must be a real date as yyyy-mm-dd.');
      if (q.to && !isDayString(q.to)) throw new BadRequestException('to must be a real date as yyyy-mm-dd.');
      where.visitAt = {};
      if (q.from) where.visitAt.gte = new Date(q.from + 'T00:00:00+07:00');
      // Half-open on the Bangkok day, so the final second of `to` is inside its own range.
      if (q.to) where.visitAt.lt = new Date(new Date(q.to + 'T00:00:00+07:00').getTime() + 86_400_000);
    }
    if (q.search) {
      where.AND = [{ OR: [
        { customerName: { contains: q.search, mode: 'insensitive' } },
        { visitNo: { contains: q.search, mode: 'insensitive' } },
        { note: { contains: q.search, mode: 'insensitive' } },
      ] }];
    }
    // ── Old Customer report filters (2026-12-03) ──
    // New / Old is the answer the form already records; "blank" finds the walk-ins nobody answered.
    if (q.customerKind) {
      if (!['new', 'existing', 'blank'].includes(q.customerKind)) throw new BadRequestException('customerKind must be new, existing or blank.');
      where.customerKind = q.customerKind === 'blank' ? null : q.customerKind;
    }
    if (q.customerPurpose) {
      if (!OLD_CUSTOMER_PURPOSE_KEYS.includes(q.customerPurpose)) throw new BadRequestException(`Unknown purpose of visit: ${q.customerPurpose}`);
      where.customerPurposes = { has: q.customerPurpose };
    }
    // Project and Unit are the PURCHASED unit's - the deal the visit names - matched the way the
    // picker matches them, so a unit found when the visit was recorded is found again here.
    if (q.project?.trim() || q.unit?.trim()) {
      const deal: Record<string, unknown>[] = [];
      const project = q.project?.trim();
      const unit = q.unit?.trim();
      if (project) {
        const projects = await this.db.project.findMany({ where: { name: { contains: project, mode: 'insensitive' } }, select: { id: true } });
        deal.push({ OR: [
          { projectName: { contains: project, mode: 'insensitive' } },
          ...(projects.length ? [{ projectId: { in: projects.map((p) => p.id) } }] : []),
        ] });
      }
      if (unit) {
        const units = await this.db.unit.findMany({ where: { room: { contains: unit, mode: 'insensitive' } }, select: { id: true }, take: 500 });
        const ids = units.map((u) => u.id);
        deal.push({ OR: [
          { unit: { contains: unit, mode: 'insensitive' } },
          ...(ids.length ? [{ unitId: { in: ids } }, { unitIds: { hasSome: ids } }] : []),
        ] });
      }
      // no cap: a cap would silently drop visits past it, and only ids are read
      const deals = await this.db.booking.findMany({ where: { AND: deal } as never, select: { id: true } });
      // a Mango sale is the visit's Unit text, which carries its project and room (`mangoUnitNo`)
      const mangoUnit = { AND: [
        { unitNo: { contains: MANGO_UNIT_MARK } },
        ...[project, unit].filter(Boolean).map((t) => ({ unitNo: { contains: t, mode: 'insensitive' } })),
      ] };
      where.AND = [...(where.AND ?? []), { OR: [{ bookingId: { in: deals.map((d) => d.id) } }, mangoUnit] }];
    }
    const take = Math.min(parseInt(q.limit || '200') || 200, 500);
    const rows = await this.db.officeVisit.findMany({ where, orderBy: { visitAt: 'desc' }, take });
    return this.decorate(rows);
  }

  /**
   * สิทธิ์เข้าถึง office visit ระดับ record:
   *   manager/super_admin/admin → ทั้งหมด
   *   เจ้าของ (saleId / createdById) → ของตัวเอง
   *   Agency Support Manager / Businessman (ตาม position) → ของใครก็ได้
   */
  private async assertOfficeVisitAccess(row: { createdById?: string | null; saleId?: string | null; saleIds?: string[] | null }, userId: string, role: string) {
    if (mayOpenOfficeVisit({ userId, role }, row)) return;
    const emp = await this.db.employee.findFirst({ where: { userId }, select: { position: true } }).catch(() => null);
    if (!mayOpenOfficeVisit({ userId, role, position: emp?.position }, row)) throw new ForbiddenException('You can only access your own office visits');
  }

  /**
   * Who follows up after this visit, and about whom: the person named on the report, else the first
   * salesperson on it, else whoever recorded it. Somebody with no employee record can hold neither an
   * activity nor a task, so then only their phone rings.
   */
  private async followUpFrom(v: {
    id: string; agencyId?: string | null; customerName?: string | null; nextAction?: unknown;
    followUpResponsibleId?: unknown; saleIds?: string[] | null; saleId?: string | null; createdById: string;
  }): Promise<FollowUpOf> {
    const userId = String(v.followUpResponsibleId || v.saleIds?.[0] || v.saleId || v.createdById);
    const [emp, agency] = await Promise.all([
      this.db.employee.findFirst({ where: { userId, isActive: true }, select: { id: true, name: true } }),
      v.agencyId ? this.db.agency.findUnique({ where: { id: v.agencyId }, select: { id: true, name: true } }) : null,
    ]);
    return {
      type: 'office_visit', id: v.id, who: agency?.name ?? v.customerName ?? 'the visitor', agencyId: agency?.id ?? null,
      employeeId: emp?.id ?? null, employeeName: emp?.name, userId, nextPlan: typeof v.nextAction === 'string' ? v.nextAction : null,
    };
  }

  async findOne(id: string, userId?: string, role?: string) {
    const row = await this.db.officeVisit.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Office visit not found');
    if (userId) await this.assertOfficeVisitAccess(row, userId, role ?? '');
    return (await this.decorate([row]))[0];
  }

  async update(id: string, userId: string, role: string, dto: any, user?: RequestUser) {
    const row = await this.db.officeVisit.findUnique({ where: { id } });
    if (!row) throw new NotFoundException();
    if (row.deletedAt) throw new BadRequestException('This office visit was deleted and can no longer be edited');
    await this.assertOfficeVisitAccess(row, userId, role);
    const {
      id: _id, visitNo: _vn, createdById: _cb, createdAt: _ca, updatedAt: _ua,
      agencyName: _an, saleName: _sn, createdByName: _cbn, photoCount: _pc,
      closerName: _cn, agencyStaffName: _asn, agencyStaffPosition: _asp,
      purchasedUnit: _pu, followUpResponsibleName: _frn, // read-only, added by decorate()
      reportStatus, // ไม่ใช่คอลัมน์ของ visit — เขียนลงที่ lead แทน
      // the link to the appointment an arrival created is set once, never by the edit form
      appointmentId: _appt, meetingMode: _mm, visitProjectIds: _vp, deletedAt: _da, deletedById: _dbi, deleteReason: _dr,
      ...data
    } = dto;
    // keep the primary saleId in sync with the multi-assignee saleIds when reassigned
    const saleIds = Array.isArray(data.saleIds)
      ? [...new Set(data.saleIds.map(String).filter(Boolean))] as string[]
      : undefined;
    // derive status from the effective report fields (grandfather: only recomputed on save)
    const effPurpose = data.purpose !== undefined ? data.purpose : row.purpose;
    const effNote = data.note !== undefined ? data.note : row.note;
    const effResult = data.result !== undefined ? data.result : row.result;
    // the same validation create uses, so an edit cannot store a status create would refuse
    if (data.nextPlanStatus !== undefined) data.nextPlanStatus = normaliseNextPlanStatus(data.nextPlanStatus);
    // the places create accepts, and no other (2026-12-30): an unknown place is left as it was
    if (data.location !== undefined && !(VISIT_LOCATIONS as readonly string[]).includes(data.location)) delete data.location;

    // Old Customer report (2026-12-03) — judged on the visit as it will be after this save, so an
    // edit that switches New ↔ Old clears or asks for exactly what create would.
    const eff = <K extends string>(k: K) => (data[k] !== undefined ? data[k] : (row as Record<string, unknown>)[k]);
    const oldCustomer = oldCustomerPatch({
      purpose: effPurpose, customerKind: eff('customerKind') as string | null,
      customerPurposes: eff('customerPurposes'), customerPurposeOther: eff('customerPurposeOther'),
      followUpRequired: eff('followUpRequired'), followUpResponsibleId: eff('followUpResponsibleId'),
      nextAction: eff('nextAction'), nextVisitDate: eff('nextVisitDate'),
    });
    if (oldCustomer.error) throw new BadRequestException(oldCustomer.error);
    Object.assign(data, oldCustomer.patch);
    if (data.bookingId === '') data.bookingId = null;
    // A NEWLY chosen purchased unit is checked like on create; one already on the visit is not
    // re-judged, so somebody who cannot see that deal can still correct the rest of the report.
    const isOld = isOldCustomerVisit({ purpose: effPurpose, customerKind: eff('customerKind') as string | null });
    const asker = user ?? ({ id: userId, role } as RequestUser);
    const customer: VisitCustomer = { leadId: eff('leadId'), name: eff('customerName'), phone: eff('customerPhone') };
    // A Mango sale lives in the visit's Unit (see create); choosing another unit, or no unit, or
    // leaving the old-customer report, takes it away again.
    const unitWrite = purchasedUnitWrite({
      sent: data.bookingId, sentProvided: data.bookingId !== undefined, storedUnitNo: row.unitNo,
      unitNoSent: data.unitNo !== undefined, oldCustomer: isOld,
    });
    if (unitWrite.error) throw new BadRequestException(unitWrite.error);
    if (unitWrite.mango) data.unitNo = mangoUnitNo(await this.mangoSaleToLink(asker, unitWrite.mango, customer));
    if (unitWrite.unitNo === null) data.unitNo = null;
    if (unitWrite.bookingId === null) data.bookingId = null;
    if (data.bookingId && data.bookingId !== row.bookingId && isOld) {
      const deal = await this.purchasedDealToLink(asker, String(data.bookingId), customer);
      if (deal.leadId) data.leadId = deal.leadId;
    }
    if (data.nextVisitTime !== undefined) data.nextVisitTime = timeText(data.nextVisitTime);
    const derivedStatus = this.reportComplete({
      purpose: effPurpose, customerKind: eff('customerKind') as string | null,
      customerPurposes: data.customerPurposes, note: effNote, result: effResult,
    }) ? 'completed' : 'checked_in';

    // Phase 4 — switching the type must CLEAR the fields the new type hides, even though the form
    // has already stopped showing them. Otherwise a Site Visit keeps the agency of the Agency Visit
    // it used to be: invisible on screen, perfectly visible in every report that groups by agency.
    //
    // An edit that names no type comes from the Office Visit form, which has none: there the type
    // follows the answers (2026-12-08, `answersChangedType`), and what was typed is kept - a name
    // entered on that form must not be cleared for being hidden on another one.
    const typeSent = data.visitType !== undefined;
    if (!typeSent && answersChangedType(row, {
      purpose: effPurpose as string | null, customerKind: eff('customerKind') as string | null, broughtCustomer: eff('broughtCustomer') as string | null,
    })) data.visitType = null;
    const effType = data.visitType !== undefined ? data.visitType : row.visitType;
    let clearPatch: Record<string, null> = {};
    let cleared: string[] = [];
    if (isVisitType(effType)) {
      const merged = { ...row, ...data } as Record<string, unknown>;
      const typed = applyTypeRules(effType, merged);
      const problem = missingFieldsError(effType, typed.missing);
      if (problem) throw new BadRequestException(problem);
      if (typeSent) {
        clearPatch = typed.patch;
        cleared = typed.cleared;
        // an old customer's Mango unit is the purchased unit, not the free-text Unit the type hides
        if (isOld && 'unitNo' in clearPatch && mangoRefOfUnitNo(eff('unitNo'))) {
          delete clearPatch.unitNo;
          cleared = cleared.filter((f) => f !== 'unitNo');
        }
      }
      // the name is required in the database: a type without a customer stores what create stores
      if ('customerName' in clearPatch) {
        delete clearPatch.customerName;
        data.customerName = NO_CUSTOMER_NAME;
      }
    }

    /**
     * The follow-up (2026-12-08). Placed BEFORE the report is written as finished: if it cannot be placed
     * the save fails with the visit as it was, and saving again finds the follow-up and only finishes the
     * rest. The other way round a failure would leave a finished report with nothing to follow.
     */
    const hasFollowUp = (await this.followUps?.has('office_visit', id)) ?? false;
    const step = this.followUps ? visitFollowUpStep({
      completedBefore: row.status === 'completed', completed: derivedStatus === 'completed',
      followUpRequired: data.followUpRequired, nextPlanStatus: eff('nextPlanStatus'), time: eff('nextVisitTime') as string | null, hasFollowUp,
    }) : 'none';
    if (step === 'required' || step === 'keep') {
      const next = await this.followUps!.check(await this.followUpFrom({
        id, agencyId: eff('agencyId') as string | null, customerName: eff('customerName') as string | null, nextAction: eff('nextAction'),
        followUpResponsibleId: eff('followUpResponsibleId'), saleIds: saleIds ?? row.saleIds, saleId: row.saleId, createdById: row.createdById,
      }), { date: dayText(eff('nextVisitDate')) || dayText(row.nextVisitDate), time: eff('nextVisitTime') }, step === 'required');
      if (next) await this.followUps!.place(next, userId);
    }

    const updated = await this.db.officeVisit.update({
      where: { id },
      data: {
        ...data,
        ...clearPatch,
        ...(saleIds ? { saleIds, saleId: saleIds[0] ?? null } : {}),
        status: derivedStatus,
        visitAt: data.visitAt ? new Date(data.visitAt) : undefined,
        // null clears it (an old customer's "No follow-up"); empty / absent leaves it as stored
        nextVisitDate: data.nextVisitDate === null ? null : data.nextVisitDate ? new Date(data.nextVisitDate) : undefined,
        photos: data.photos !== undefined ? (Array.isArray(data.photos) ? data.photos : []) : undefined,
      },
    });
    if (step === 'call_off') await this.followUps!.callOff('office_visit', id, 'The visit report says there is no follow-up.');
    if (cleared.length) {
      this.logger.log(`Visit ${updated.visitNo}: ${cleared.join(', ')} cleared by the visit type`);
    }

    // Report Status → เขียนลงที่ lead ที่ผูก (หรือจับคู่ด้วยเบอร์) เหมือนตอนสร้าง
    let reportStatusChanged = false;
    // Set when the visit could not tell which of the customer's deals it was about.
    let dealSyncNote: string | null = null;
    if (reportStatus) {
      let leadId: string | null = updated.leadId;
      if (!leadId) {
        const digits = String(updated.customerPhone ?? '').replace(/\D/g, '');
        if (digits.length >= 6) {
          const lead = await this.db.customerLead.findFirst({
            where: { OR: [{ phone: { contains: digits.slice(-8) } }, { mobile: { contains: digits.slice(-8) } }] },
            select: { id: true }, orderBy: { createdAt: 'desc' },
          }).catch(() => null);
          leadId = lead?.id ?? null;
        }
      }
      if (leadId) {
        // compare against the lead's current reportStatus so we only log a real change
        const prevLead = await this.db.customerLead.findUnique({ where: { id: leadId }, select: { reportStatus: true } }).catch(() => null);
        reportStatusChanged = String(prevLead?.reportStatus ?? '') !== String(reportStatus);
        await this.db.customerLead.update({ where: { id: leadId }, data: { reportStatus: String(reportStatus) } }).catch(() => {});
        dealSyncNote = await this.moveLinkedDealByReportStatus(leadId, reportStatus, updated, userId);
      }
    }
    this.realtime.emitChange('appointments', { agencyId: updated.agencyId ?? undefined });
    // Edit history: log ONLY the fields whose value actually changed (not the whole submitted form).
    // Normalize so dates compare by time, arrays/objects by content, and ''/null/undefined all read empty.
    const norm = (v: unknown): string =>
      v === undefined || v === null || v === '' ? ''
        : v instanceof Date ? v.toISOString()
        : typeof v === 'object' ? JSON.stringify(v)
        : String(v);
    const dateKeys = new Set(['visitAt', 'nextVisitDate']);
    const changed = Object.keys(data).filter((k) => {
      if (k === 'status') return false; // derived, not a user edit
      if (dateKeys.has(k)) {
        const a = (data as any)[k] ? new Date((data as any)[k]).toISOString() : '';
        const b = (row as any)[k] ? new Date((row as any)[k]).toISOString() : '';
        return a !== b;
      }
      return norm((data as any)[k]) !== norm((row as any)[k]);
    });
    // Report Status is stored on the lead, not the visit — tracked separately above.
    if (reportStatusChanged) changed.push('reportStatus');
    void this.audit.log(userId, 'update', 'office_visit', id, { changes: changed });
    return { ...(await this.decorate([updated]))[0], dealSyncNote };
  }

  async complete(id: string, userId: string, role?: string) {
    const row = await this.db.officeVisit.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Office visit not found');
    if (row.deletedAt) throw new BadRequestException('This office visit was deleted');
    await this.assertOfficeVisitAccess(row, userId, role ?? '');
    if (this.followUps && visitFollowUpStep({
      completedBefore: row.status === 'completed', completed: true, followUpRequired: row.followUpRequired, hasFollowUp: false,
    }) === 'required') {
      const next = await this.followUps.check(await this.followUpFrom(row), { date: dayText(row.nextVisitDate), time: row.nextVisitTime }, true);
      if (next) await this.followUps.place(next, userId);
    }
    const updated = await this.db.officeVisit.update({ where: { id }, data: { status: 'completed' } });
    this.realtime.emitChange('appointments', { agencyId: updated.agencyId ?? undefined });
    void this.audit.log(userId, 'update', 'office_visit', id, { changes: ['status'], status: 'completed' });
    return (await this.decorate([updated]))[0];
  }

  async remove(id: string, userId: string, role: string, reason: string) {
    const row = await this.db.officeVisit.findUnique({ where: { id }, select: { id: true, createdById: true, agencyId: true, deletedAt: true, appointmentId: true, visitNo: true } });
    if (!row) throw new NotFoundException('Office visit not found');
    if (row.deletedAt) return { ok: true }; // already deleted — idempotent
    // Permission: admin/manager, Agency Support Manager, or the CREATOR (an assigned sale alone can't delete).
    let allowed = ADMIN_ROLES.includes(role) || row.createdById === userId;
    if (!allowed) {
      const emp = await this.db.employee.findFirst({ where: { userId }, select: { position: true } }).catch(() => null);
      allowed = !!emp && ['agency_support_manager', 'businessman'].includes(emp.position as string);
    }
    if (!allowed) throw new ForbiddenException('You do not have permission to delete this office visit');
    if (!reason || !reason.trim()) throw new BadRequestException('A deletion reason is required');
    await this.db.$transaction(async (tx) => {
      await tx.officeVisit.update({ where: { id }, data: { deletedAt: new Date(), deleteReason: reason.trim(), deletedById: userId } });
      // A visit made by "Customer arrived": with the visit gone, the appointment is open again rather
      // than showing Arrived with nothing behind it — and its history says why.
      if (row.appointmentId) {
        const reopened = await tx.appointment.updateMany({
          where: { id: row.appointmentId, status: 'checked_in' },
          data: { status: 'pending', checkInAt: null },
        });
        if (reopened.count) {
          await tx.appointmentEvent.create({
            data: {
              appointmentId: row.appointmentId, action: 'arrival_undone', byUserId: userId,
              reason: `Office visit ${row.visitNo} deleted: ${reason.trim()}`,
              changes: { status: ['checked_in', 'pending'], visitNo: [row.visitNo, null] },
            },
          });
        }
      }
    });
    void this.audit.log(userId, 'delete', 'office_visit', id, { reason: reason.trim() });
    await this.followUps?.callOff('office_visit', id, 'The office visit was deleted.');
    this.realtime.emitChange('appointments', { agencyId: row.agencyId ?? undefined });
    return { ok: true };
  }
}
