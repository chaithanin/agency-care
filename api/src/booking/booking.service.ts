import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { CustomerSightService } from '../common/customer-sight';
import { WorkVisibilityService, workVisibility } from '../common/work-visibility';
import { assertDealInSight, assertMayAttach } from '../deals/deal-sight';
import { PrismaService } from '../prisma/prisma.service';
import {
  QUOTA_BASIS, provenanceOf, quotaTotals, rollUpQuota,
} from './quota-report.rules';
import { MERGED_STAGE } from '../common/report-status-stage';
import { RequestUser } from '../common/current-user.decorator';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditSnapshot, recordAudit } from '../audit/audit-record';

/** History entity for one Price List sheet import (owner, 2026-12-01: History on every page). */
export const PRICE_LIST_IMPORT_ENTITY = 'price_list_import';
/** History entity for one room on the Price List. */
export const UNIT_ENTITY = 'unit';
/** The unit fields a hand edit can change - what a History row compares. */
const UNIT_FIELDS = ['building', 'floor', 'roomType', 'status', 'size', 'view', 'furniture', 'note', 'promoNote', 'priceTC', 'priceFQ', 'priceTQ', 'isPromo'];
const unitLabel = (u: { project?: string | null; room?: string | null }) => ({ name: [u.project, u.room].filter(Boolean).join(' ') || 'unit' });
import { stripSystemFields } from '../common/sanitize';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { StorageService, UploadFile } from '../storage/storage.service';
import { CommissionService } from '../commission/commission.service';
import { CommissionSettingsService } from '../commission/commission-settings.service';
import { LIST_CAP, applyCap, cappedTake } from '../common/capped-list';
import {
  BookingListFilter, BookingProject, UnitRow, andAlso, bookedMoveWhere, bookedOn, bookingListWhere, bookingPageSightWhere, bookingPrice,
  bookingUnits, idList, newestBookedFirst, pickedUnitIds, viewingDateOf, viewingDay,
} from './booking-list.rules';

/** What the Booking tab sends: the filter, with the project by name and the sellers as a comma list (#40). */
type BookingListQuery = Omit<BookingListFilter, 'project' | 'sellerIds'> & { project?: string; sellers?: string };
import { UnitHoldService } from '../deals/unit-hold.service';
import {
  AVAILABLE_STATUS, BOOKED_STATUS, STATUS_LADDER, UNIT_JUST_TAKEN, cancelReleaseWhere, feedStatusOf, feedUnitWrite,
  freeUnitWhere, manualEditClearsLink, newBookingUnitRefusal, staleUnitEdit,
} from '../deals/unit-link.rules';

// ลำดับ workflow: reserve → booking → deposit → contract → transfer → completed
// Phase 1: 'reserve' merged into 'holding_reservation' (the sub status says which it is).
export const BOOKING_STAGES = [MERGED_STAGE, 'booking', 'deposit', 'contract', 'transfer', 'completed'] as const;

@Injectable()
export class BookingService {
  private readonly logger = new Logger(BookingService.name);

  constructor(
    private prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
    private readonly storage: StorageService,
    private readonly commission: CommissionService,
    // optional only for bare unit tests; always present in the app
    @Optional() private readonly rates?: CommissionSettingsService,
    // A booking IS a deal row, and this page moves its stage three ways (edit, advance, revert).
    // Optional for the same reason as `rates`.
    @Optional() private readonly unitHold?: UnitHoldService,
    // Who sees which deal (deals/deal-sight.ts). Global in the app; optional for the bare unit tests.
    @Optional() private sightService?: CustomerSightService,
  ) {}

  private get sight(): CustomerSightService {
    return (this.sightService ??= new CustomerSightService(this.prisma, new WorkVisibilityService(this.prisma)));
  }

  /**
   * The bookings this person sees on the Booking page, for an `AND`; `null` for management. Since the
   * sales team may open the page (owner, 2026-12-15, #15) it is the deals they are ON - as seller or
   * closer, and a team leader's team's - read from the shared sight (booking-list.rules.ts
   * `bookingPageSightWhere`). The sight's deal read is skipped: this rule does not use it.
   */
  private async bookingsInSight(user: RequestUser): Promise<Record<string, unknown> | null> {
    return bookingPageSightWhere(await this.sight.sightFor(user, { deals: false })) as Record<string, unknown> | null;
  }

  /**
   * Changing a booking takes the deal's own rule: a manager, or a booking in their sight. These routes
   * took no user at all, so anyone could set themselves as the seller of any deal and with it see
   * its customer and agency. `user` is absent only for in-process callers.
   */
  private async assertMayChange(user: RequestUser | undefined, id: string) {
    if (!user || workVisibility(user) === 'company') return null;
    const b = await this.prisma.booking.findUnique({
      where: { id }, select: { saleId: true, closerId: true, createdById: true, leadId: true, agencyId: true },
    });
    if (!b) throw new NotFoundException('Booking not found');
    const s = await this.sight.sightFor(user);
    await assertDealInSight(this.prisma, s, b);
    return { s, b };
  }

  // ── HR-00047: Price List PDF files (versioned) ──
  async listPriceListFiles(project?: string) {
    return this.prisma.priceListFile.findMany({
      where: project ? { project } : {},
      orderBy: [{ project: 'asc' }, { version: 'desc' }, { createdAt: 'desc' }], take: 500,
    });
  }

  async addPriceListFile(file: UploadFile, dto: Record<string, unknown>, userId?: string) {
    const fileUrl = await this.storage.save(file, 'price-lists');
    const project = dto.project ? String(dto.project).trim() : null;
    const last = await this.prisma.priceListFile.findFirst({ where: { project }, orderBy: { version: 'desc' }, select: { version: true } });
    // ตั้ง version ก่อนหน้าเป็น inactive (ล่าสุดเป็นตัวใช้งาน)
    if (project !== undefined) await this.prisma.priceListFile.updateMany({ where: { project }, data: { isActive: false } }).catch(() => {});
    const created = await this.prisma.priceListFile.create({
      data: {
        project, fileUrl, fileName: file.originalname,
        effectiveDate: dto.effectiveDate ? new Date(String(dto.effectiveDate)) : null,
        expiryDate: dto.expiryDate ? new Date(String(dto.expiryDate)) : null,
        version: (last?.version ?? 0) + 1, note: dto.note ? String(dto.note) : null,
        isActive: true, uploadedById: userId ?? null,
      },
    });
    await this.audit.log(userId, 'create', 'price_list_file', created.id, { after: { project, fileName: file.originalname, version: created.version } }).catch(() => {});
    return created;
  }

  async setPriceListFileActive(id: string, isActive: boolean, userId?: string) {
    const before = await this.prisma.priceListFile.findUnique({ where: { id }, select: { isActive: true } }).catch(() => null);
    const row = await this.prisma.priceListFile.update({ where: { id }, data: { isActive } });
    const diff = auditChanges(before, row as unknown as Record<string, unknown>, ['isActive'], { name: row.fileName });
    if (diff.changes.length) recordAudit(this.audit, userId, 'update', 'price_list_file', id, diff);
    return row;
  }

  async deletePriceListFile(id: string, userId?: string) {
    const f = await this.prisma.priceListFile.delete({ where: { id } });
    await this.audit.log(userId, 'delete', 'price_list_file', id, { before: { fileName: f.fileName } }).catch(() => {});
    return f;
  }

  /** Booking = Deal ตารางเดียวกัน — แจ้ง channel 'deals' ให้ทั้งสองหน้า refresh */
  private syncDeals(id?: string) { this.realtime.emitChange('deals', id ? { id } : {}); }

  private async genBookingNo() {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    const prefix = `BK-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
    const count = await this.prisma.booking.count({ where: { bookingNo: { startsWith: prefix } } });
    return `${prefix}-${p(count + 1)}`;
  }

  /** The start date set in Deals → Stage Settings, which floors this list as it floors the board. */
  private async startDate(): Promise<string | null> {
    const setting = await this.prisma.dealsSetting.findUnique({ where: { id: 'singleton' } }).catch(() => null);
    return setting?.startDate ?? null;
  }

  /**
   * The Booking tab's query as the list's filter (#40): the sellers' ids out of their comma list, and
   * the project named with the ids that also stand for it. Read only when a project is asked for.
   */
  private async listFilter(q: BookingListQuery): Promise<BookingListFilter> {
    const { project: name, sellers, ...rest } = q;
    const sellerIds = idList(sellers);
    return { ...rest, ...(sellerIds.length ? { sellerIds } : {}), ...(name?.trim() ? { project: await this.projectNamed(name) } : {}) };
  }

  private async projectNamed(raw: string): Promise<BookingProject> {
    const name = raw.trim().slice(0, 200);
    const [projects, units] = await Promise.all([
      this.prisma.project.findMany({ where: { name: { equals: name, mode: 'insensitive' } }, select: { id: true } }),
      this.prisma.unit.findMany({ where: { project: { equals: name, mode: 'insensitive' } }, select: { id: true } }),
    ]);
    return { name, projectIds: projects.map((p) => p.id), unitIds: units.map((u) => u.id) };
  }

  async list(user: RequestUser, params: BookingListQuery) {
    // Booking กับ Deal คือตารางเดียวกัน — ต้อง sync ตัวกรองให้ตรงกับหน้า Deals
    // ไม่งั้น /bookings โชว์ legacy/ที่ถูกลบ/ก่อนวันเริ่ม ในขณะที่ /deals ไม่โชว์
    // The same definition the stage chips count with — see bookingListWhere.
    const where = bookingListWhere(await this.listFilter(params), await this.startDate());
    // The deals this person is on (booking-list.rules.ts `bookingPageSightWhere`): the route lets the
    // sales team in since 2026-12-15, so this is the check that keeps a seller to their own deals.
    // Added beside the project's condition, never in place of it.
    const inSight = await this.bookingsInSight(user);
    if (inSight) andAlso(where, inSight);
    // Capped, and it says so: it was a silent 500. The newest entered are read, then shown newest
    // booked first.
    const read = applyCap(
      await this.prisma.booking.findMany({ where, orderBy: { createdAt: 'desc' }, take: cappedTake(LIST_CAP.bookings) }),
      LIST_CAP.bookings,
    );
    const rows = newestBookedFirst(read.rows);

    // resolve ชื่อ agency / project / sale (ไม่มี relation ตรง — join เอง)
    const agencyIds = [...new Set(rows.map((r) => r.agencyId).filter(Boolean) as string[])];
    const projectIds = [...new Set(rows.map((r) => r.projectId).filter(Boolean) as string[])];
    const saleIds = [...new Set(rows.map((r) => r.saleId).filter(Boolean) as string[])];
    // A deal from the Leads board keeps its rooms, its customer and its booking day elsewhere than a
    // booking typed here (owner, 2026-12-15, #15: "their units show blank"), so those are read too:
    // the rooms it picked from the unit list, the customer's own name, and its first booked move.
    const unitIds = [...new Set(rows.flatMap((r) => pickedUnitIds(r)))];
    const leadIds = [...new Set(rows.filter((r) => r.leadId && !r.customerName?.trim()).map((r) => r.leadId as string))];
    const undated = rows.filter((r) => !r.bookingDate).map((r) => r.id);
    // Each of these only fills a blank: one that cannot be read leaves the blank, never the page empty.
    const quiet = <T>(what: string) => (e: unknown): T[] => { this.logger.warn(`Booking list: ${what} unavailable - ${(e as Error).message}`); return []; };
    const [agencies, projects, sales, units, leads, moves] = await Promise.all([
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      projectIds.length ? this.prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }) : [],
      saleIds.length ? this.prisma.user.findMany({ where: { id: { in: saleIds } }, select: { id: true, name: true } }) : [],
      unitIds.length
        ? this.prisma.unit.findMany({
          where: { id: { in: unitIds } },
          select: { id: true, project: true, building: true, floor: true, room: true, roomType: true, priceFQ: true, priceTC: true },
        }).catch(quiet<UnitRow>('the picked rooms'))
        : [],
      leadIds.length ? this.prisma.customerLead.findMany({ where: { id: { in: leadIds } }, select: { id: true, name: true } }).catch(quiet<{ id: string; name: string }>('the customer names')) : [],
      // the first booked move of each undated deal, found by the database, not by reading every move
      undated.length
        ? this.prisma.leadStatusHistory.groupBy({ by: ['bookingId'], where: bookedMoveWhere(undated), _min: { changedAt: true } })
          .catch(quiet<{ bookingId: string; _min: { changedAt: Date | null } }>('the booked moves'))
        : [],
    ]);
    const aMap = new Map(agencies.map((a) => [a.id, a.name]));
    const pMap = new Map(projects.map((p) => [p.id, p.name]));
    const sMap = new Map(sales.map((s) => [s.id, s.name]));
    const uMap = new Map((units as UnitRow[]).map((u) => [u.id, u]));
    const lMap = new Map((leads as { id: string; name: string }[]).map((l) => [l.id, l.name]));
    const firstBooked = new Map((moves as { bookingId: string; _min: { changedAt: Date | null } }[]).map((m) => [m.bookingId, m._min.changedAt]));
    const items = rows.map((r) => {
      const projectDisplay = r.projectId ? pMap.get(r.projectId) ?? null : r.projectName;
      const rooms = bookingUnits(r, uMap, projectDisplay ?? r.interestedProjects?.[0] ?? null);
      const price = bookingPrice(r, rooms);
      const booked = bookedOn(r, firstBooked.get(r.id));
      return {
        ...r,
        agencyName: r.agencyId ? aMap.get(r.agencyId) ?? null : null,
        // a Leads-board deal picked its rooms from the unit list, so its project is theirs
        projectDisplay: projectDisplay ?? rooms.find((u) => u.project)?.project ?? r.interestedProjects?.[0] ?? null,
        saleName: r.saleId ? sMap.get(r.saleId) ?? null : null,
        /** Every room of the deal, picked or typed (booking-list.rules.ts `bookingUnits`). */
        rooms,
        /** The customer's name on the deal, else on their profile; `leadId` opens the profile. */
        customerDisplay: r.customerName?.trim() || (r.leadId ? lMap.get(r.leadId) ?? null : null),
        price: price.price,
        priceFrom: price.from,
        bookedOn: booked.day,
        bookedFrom: booked.from,
        /** The day the customer viewed the room, when someone has set it (#15). */
        viewedOn: viewingDay(r),
      };
    });
    return { items, truncated: read.truncated, cap: LIST_CAP.bookings };
  }

  async create(user: RequestUser, body: Record<string, unknown>) {
    // A booking puts its agency in the creator's sight, so it must be one already in theirs (owner,
    // 2026-12-10). The agency picker on this page reads GET /agencies, which offers exactly those.
    const agencyId = typeof body.agencyId === 'string' ? body.agencyId.trim() : '';
    if (agencyId) await assertMayAttach(this.prisma, await this.sight.sightFor(user), { agencyId });
    // A unit from the master list is asked about BEFORE anything is written, so a refusal
    // leaves no booking behind and uses no booking number. See `newBookingUnitRefusal`.
    const unitId = typeof body.unitId === 'string' ? body.unitId.trim() : '';
    if (unitId) {
      const unit = await this.prisma.unit.findUnique({
        where: { id: unitId }, select: { id: true, status: true, bookingId: true },
      });
      const refusal = newBookingUnitRefusal(unit);
      if (refusal) throw new BadRequestException(refusal);
    }
    const bookingNo = await this.genBookingNo();
    const num = (v: unknown) => (v === '' || v == null ? null : Number(v));
    // Commission PR 2: fill in the agency's rate (a rate sent with the booking wins)
    const prefill = (await this.rates?.prefillForAgency((body.agencyId as string) || null).catch(() => null)) ?? null;
    // The booking and the unit it takes are written together or not at all. The unit is taken
    // only if it is STILL free: the check above read it a moment ago, and a moment is long enough
    // for another booking to be saved. A write that changes no row means exactly that.
    const b = await this.prisma.$transaction(async (tx) => {
      const made = await tx.booking.create({
        data: {
          bookingNo,
          commissionPct: num(body.commissionPct) ?? prefill?.ratePct ?? null,
          commissionPctPrefill: prefill?.ratePct ?? null,
          commissionPctPrefillSource: prefill?.source ?? null,
          // a booking is a Reservation: it lands on the merged stage carrying that sub status,
          // so it still appears on the board and still counts as Reservation in every report
          status: (body.status as string) || MERGED_STAGE,
          funnelStage: (body.status as string) || MERGED_STAGE,
          subStatus: body.status ? null : 'reservation',
          agencyId: (body.agencyId as string) || null,
          projectId: (body.projectId as string) || null,
          projectName: (body.projectName as string) || null,
          building: (body.building as string) || null,
          floor: (body.floor as string) || null,
          unit: (body.unit as string) || null,
          roomType: (body.roomType as string) || null,
          sellingPrice: num(body.sellingPrice),
          discount: num(body.discount),
          promotion: (body.promotion as string) || null,
          customerName: (body.customerName as string) || null,
          agentName: (body.agentName as string) || null, // เอเจนต์ผู้แนะนำ (จ่ายค่าคอม)
          saleId: (body.saleId as string) || user.id,
          bookingFee: num(body.bookingFee),
          deposit: num(body.deposit),
          paymentMethod: (body.paymentMethod as string) || null,
          bookingDate: body.bookingDate ? new Date(body.bookingDate as string) : null,
          expireDate: body.expireDate ? new Date(body.expireDate as string) : null,
          viewingDate: viewingDateOf(body.viewingDate),
          note: (body.note as string) || null,
          createdById: user.id,
        },
      });
      if (unitId) {
        const took = await tx.unit.updateMany({
          where: freeUnitWhere(unitId), data: { status: BOOKED_STATUS, bookingId: made.id },
        });
        if (took.count !== 1) throw new ConflictException(UNIT_JUST_TAKEN);
      }
      return made;
    });
    await this.audit.log(user.id, 'create', 'booking', b.id, {
      after: { agency: b.agencyId, project: b.projectId ?? b.projectName, stage: b.status },
    });
    this.syncDeals(b.id);
    return b;
  }

  async update(id: string, body: Record<string, unknown>, userId?: string, user?: RequestUser) {
    const may = await this.assertMayChange(user, id);
    // The hand-written delete list this replaced covered id/bookingNo/timestamps/createdById and
    // three display-only fields, and left the provenance columns settable: dataScope,
    // reportEligible, importedByUserId, importBatchId, importedAt. Flipping dataScope off 'legacy'
    // is how imported rows would start appearing in reports — the exact hazard the July hotfix was
    // about. The shared list already covers them, so the denylist lives in one place instead of
    // being re-remembered per endpoint.
    const data: Record<string, unknown> = stripSystemFields(body, [
      'bookingNo',      // issued by the server
      'createdById',
      'agencyName', 'projectDisplay', 'saleName', // display-only, derived on read
    ]);
    for (const k of ['sellingPrice', 'discount', 'bookingFee', 'deposit']) if (k in data) data[k] = data[k] === '' || data[k] == null ? null : Number(data[k]);
    // a customer or an agency attached here comes into their sight, so it must be in it already
    if (may) {
      const pick = (k: string) => (k in data ? ((data[k] as string) || null) : undefined);
      await assertMayAttach(this.prisma, may.s, { leadId: pick('leadId'), agencyId: pick('agencyId') }, may.b);
    }
    // "" ต้องกลายเป็น null ไม่ใช่ปล่อยเป็นสตริงว่าง (Prisma จะ error: Expected ISO-8601 DateTime)
    for (const k of ['bookingDate', 'expireDate']) {
      if (k in data) {
        const d = data[k] ? new Date(data[k] as string) : null;
        data[k] = d && !isNaN(d.getTime()) ? d : null;
      }
    }
    // the viewing date is refused when it is not a day, rather than quietly saved as none
    if ('viewingDate' in data) data.viewingDate = viewingDateOf(data.viewingDate);
    const before = await this.prisma.booking.findUnique({
      where: { id }, select: { sellingPrice: true, discount: true },
    });
    const b = await this.prisma.booking.update({ where: { id }, data: data as never });
    if ('status' in data) await this.unitHold?.syncQuietly(id, 'booking edit');
    this.syncDeals(id);
    await this.audit.log(userId, 'update', 'booking', id, { changes: Object.keys(data) });

    // Phase 3 — the commission basis moved, so the entries that may still move follow it. Entries at
    // or past approval are deliberately left alone: they are corrected with an explicit adjustment.
    const priceMoved = before && (before.sellingPrice !== b.sellingPrice || before.discount !== b.discount);
    if (priceMoved) {
      await this.commission
        .recalculate(id, userId ? ({ id: userId, role: 'system' } as never) : null, 'Sale price or discount changed')
        .catch((e) => this.logger.warn(`commission recalculation failed for ${id}: ${(e as Error).message}`));
    }
    return b;
  }

  /** ลำดับ stage เดียวกับหน้า Deals — ดึงจาก DealStage (ไม่รวม lost/cancelled) */
  private async pipelineStages(): Promise<string[]> {
    const stages = await this.prisma.dealStage.findMany({
      where: { isActive: true, isLost: false },
      orderBy: { sortOrder: 'asc' },
      select: { key: true },
    }).catch(() => [] as { key: string }[]);
    // เผื่อ DealStage ว่าง (ยังไม่ seed) — fallback เป็นชุดเดิม
    return stages.length ? stages.map((s) => s.key)
      : [MERGED_STAGE, 'booking', 'deposit', 'contract', 'transfer', 'completed'];
  }

  // เลื่อนไปสถานะถัดไปใน workflow
  async advance(id: string, userId?: string, user?: RequestUser) {
    await this.assertMayChange(user, id);
    const b = await this.prisma.booking.findUnique({ where: { id }, select: { status: true } });
    if (!b) throw new NotFoundException('Booking not found');
    const STAGES = await this.pipelineStages();
    let idx = STAGES.indexOf(b.status);
    if (idx < 0) idx = 0; // อยู่ stage นอกลำดับ (เช่น cancelled) → เริ่มจากต้น
    if (idx >= STAGES.length - 1) throw new BadRequestException('Already at the final stage');
    const nextStage = STAGES[idx + 1];
    const updated = await this.prisma.booking.update({ where: { id }, data: { status: nextStage } });
    await this.unitHold?.syncQuietly(id, 'booking advance');
    this.syncDeals(id);
    await this.audit.log(userId, 'update', 'booking', id, { changes: ['stage'], stage: nextStage });
    return updated;
  }

  // ถอยกลับไปสถานะก่อนหน้า (เช่น Booking → Reserve) — กรณีติ๊กผิด/ลูกค้าขอกลับขั้นเดิม
  async revert(id: string, userId?: string, user?: RequestUser) {
    await this.assertMayChange(user, id);
    const b = await this.prisma.booking.findUnique({ where: { id }, select: { status: true } });
    if (!b) throw new NotFoundException('Booking not found');
    if (b.status === 'cancelled') throw new BadRequestException('This booking is cancelled — reopen it first');
    const STAGES = await this.pipelineStages();
    const idx = STAGES.indexOf(b.status);
    if (idx <= 0) throw new BadRequestException('Already at the first stage');
    const prevStage = STAGES[idx - 1];
    const updated = await this.prisma.booking.update({ where: { id }, data: { status: prevStage } });
    await this.unitHold?.syncQuietly(id, 'booking revert');
    this.syncDeals(id);
    await this.audit.log(userId, 'update', 'booking', id, { changes: ['stage'], stage: prevStage, direction: 'back' });
    return updated;
  }

  async cancel(id: string, lostReason?: string, userId?: string, user?: RequestUser) {
    await this.assertMayChange(user, id);
    // Give the rooms back - except one that was SOLD. See `cancelReleaseWhere`: a sold room is
    // put back on the room itself, by a manager, not by the Cancel button on a booking.
    const released = await this.prisma.unit
      .updateMany({ where: cancelReleaseWhere(id), data: { status: AVAILABLE_STATUS, bookingId: null } })
      .catch(() => ({ count: 0 }));
    const b = await this.prisma.booking.update({ where: { id }, data: { status: 'cancelled', lostReason: lostReason || null } });
    // Whatever still points at the booking is what was kept. Counted after the release rather
    // than before it, so the number is what is true now and not what was expected.
    const unitsKeptSold = await this.prisma.unit.count({ where: { bookingId: id } }).catch(() => 0);
    this.syncDeals(id);
    // soft-cancel → action 'update'
    await this.audit.log(userId, 'update', 'booking', id, {
      status: 'cancelled', lostReason: lostReason || null, unitsReleased: released.count, unitsKeptSold,
    });
    return { ...b, unitsReleased: released.count, unitsKeptSold };
  }

  // ── Units (ห้อง) ──
  async unitProjects() {
    const rows = await this.prisma.unit.findMany({ select: { project: true }, distinct: ['project'], orderBy: { project: 'asc' } });
    return rows.map((r) => r.project);
  }

  async listUnits(params: { project?: string; status?: string; q?: string; type?: string; promo?: string; minPrice?: string; maxPrice?: string }) {
    const where: Record<string, unknown> = {};
    if (params.project) where.project = params.project;
    if (params.status) where.status = params.status;
    if (params.type) where.roomType = params.type;
    if (params.promo === 'true') where.isPromo = true;
    if (params.q) {
      where.OR = [
        { room: { contains: params.q, mode: 'insensitive' } },
        { view: { contains: params.q, mode: 'insensitive' } },
        { roomType: { contains: params.q, mode: 'insensitive' } },
      ];
    }
    // ช่วงราคา — เทียบกับ priceFQ (ราคาอ้างอิงหลัก)
    const min = params.minPrice ? Number(params.minPrice) : undefined;
    const max = params.maxPrice ? Number(params.maxPrice) : undefined;
    if (min != null || max != null) {
      where.priceFQ = { ...(min != null ? { gte: min } : {}), ...(max != null ? { lte: max } : {}) };
    }
    return this.prisma.unit.findMany({ where, orderBy: [{ building: 'asc' }, { floor: 'asc' }, { room: 'asc' }], take: 3000 });
  }

  // สรุป price list ต่อโครงการ — จำนวนยูนิต/ว่าง/จอง/promo + ช่วงราคา (สำหรับหน้า Price List)
  async priceListStats() {
    const grouped = await this.prisma.unit.groupBy({ by: ['project', 'status'], _count: { _all: true } });
    const promo = await this.prisma.unit.groupBy({ by: ['project'], where: { isPromo: true }, _count: { _all: true } });
    const price = await this.prisma.unit.groupBy({ by: ['project'], _min: { priceFQ: true }, _max: { priceFQ: true } });
    const promoMap = new Map(promo.map((p) => [p.project, p._count._all]));
    const priceMap = new Map(price.map((p) => [p.project, { min: p._min.priceFQ, max: p._max.priceFQ }]));
    const byProject: Record<string, { project: string; total: number; available: number; booked: number; other: number; promo: number; minPrice: number | null; maxPrice: number | null }> = {};
    for (const g of grouped) {
      const p = (byProject[g.project] ??= { project: g.project, total: 0, available: 0, booked: 0, other: 0, promo: promoMap.get(g.project) ?? 0, minPrice: priceMap.get(g.project)?.min ?? null, maxPrice: priceMap.get(g.project)?.max ?? null });
      const n = g._count._all;
      p.total += n;
      if (g.status === 'available') p.available += n;
      else if (g.status === 'booked') p.booked += n;
      else p.other += n;
    }
    return Object.values(byProject).sort((a, b) => b.total - a.total);
  }

  /**
   * Units by project and building, split by ownership quota (AC-04).
   *
   * Filters apply to the UNITS, which is what the acceptance measures - "a user can filter the
   * report by each specified field and see matching units only". The same filtered set produces the
   * table, the totals and the provenance, so the three cannot disagree.
   *
   * The sold-under half is read from closed bookings, never from the unit rows: a unit's prices say
   * what it CAN be sold under, and only the booking says what it WAS sold under. See
   * quota-report.rules.ts for why the two are kept apart.
   */
  async quotaReport(q: {
    project?: string; building?: string; floor?: string; size?: string; status?: string; room?: string;
  } = {}) {
    const like = (v?: string) => (v && v.trim() ? { contains: v.trim(), mode: 'insensitive' as const } : undefined);
    const where: Record<string, unknown> = {};
    if (q.project?.trim()) where.project = q.project.trim();
    if (q.building?.trim()) where.building = q.building.trim();
    if (q.floor?.trim()) where.floor = q.floor.trim();
    if (q.size?.trim()) where.size = q.size.trim();
    if (q.status?.trim()) where.status = q.status.trim();
    const room = like(q.room);
    if (room) where.room = room;

    const units = await this.prisma.unit.findMany({
      where,
      select: {
        id: true, project: true, building: true, floor: true, room: true, size: true, status: true,
        priceTQ: true, priceFQ: true, priceTC: true, source: true, externalId: true, updatedAt: true,
      },
      orderBy: [{ project: 'asc' }, { building: 'asc' }, { room: 'asc' }],
      take: 5000,
    });

    /**
     * Closed bookings for the same projects. Only the won stages count as sold, read from the
     * database rather than a hardcoded list - the same definition the agency pages use.
     */
    const wonKeys = (await this.prisma.dealStage.findMany({ where: { isWon: true }, select: { key: true } })
      .catch(() => [] as { key: string }[])).map((k) => k.key);
    const projects = [...new Set(units.map((u) => u.project))];
    const sold = wonKeys.length && projects.length
      ? await this.prisma.booking.findMany({
          where: {
            deletedAt: null,
            status: { in: wonKeys },
            projectName: q.project?.trim() ? q.project.trim() : { in: projects },
            // A rental is not a sale under a quota.
            dealType: { not: 'rental' },
          },
          select: { projectName: true, quotaCategory: true, unitCount: true },
        }).catch(() => [] as { projectName: string | null; quotaCategory: string | null; unitCount: number | null }[])
      : [];

    const groups = rollUpQuota(
      units as never,
      sold.map((b) => ({ project: b.projectName, building: null, quotaCategory: b.quotaCategory, unitCount: b.unitCount })),
    );

    return {
      groups,
      totals: quotaTotals(groups),
      basis: QUOTA_BASIS,
      provenance: provenanceOf(units as never),
      /**
       * The filter options come from the rows themselves, so a filter can never offer a value that
       * matches nothing. The master-plan view AC-04 also asks for needs the plan images from AC-01,
       * which are not in the system yet - saying so beats an empty tab.
       */
      options: {
        projects: [...new Set(units.map((u) => u.project))].sort(),
        buildings: [...new Set(units.map((u) => u.building).filter(Boolean) as string[])].sort(),
        floors: [...new Set(units.map((u) => u.floor).filter(Boolean) as string[])].sort(),
        sizes: [...new Set(units.map((u) => u.size).filter(Boolean) as string[])].sort(),
      },
      masterPlanView: { available: false, reason: 'Floor and master plans are not stored for units yet (AC-01).' },
    };
  }

  // ตั้ง/ยกเลิก promo (hot deal) ให้ยูนิต
  async setUnitPromo(id: string, isPromo: boolean, promoNote?: string, userId?: string) {
    const before = await this.prisma.unit.findUnique({ where: { id }, select: { isPromo: true, promoNote: true } }).catch(() => null);
    const row = await this.prisma.unit.update({ where: { id }, data: { isPromo, promoNote: promoNote ?? null } });
    const diff = auditChanges(before, row as unknown as Record<string, unknown>, ['isPromo', 'promoNote'], unitLabel(row));
    if (diff.changes.length) recordAudit(this.audit, userId, 'update', UNIT_ENTITY, id, diff);
    return row;
  }

  // #3 — แก้ไขข้อมูลยูนิต (Price List management). ราคาที่เปลี่ยนบันทึกลง version history
  async updateUnit(id: string, dto: Record<string, unknown>, changedBy?: string) {
    const cur = await this.prisma.unit.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Unit not found');
    const num = (v: unknown) => (v === '' || v == null ? null : Number(String(v).replace(/[,\s]/g, '')) || null);
    const allow = ['building', 'floor', 'roomType', 'status', 'size', 'view', 'furniture', 'note', 'promoNote'] as const;
    const data: Record<string, unknown> = {};
    for (const k of allow) if (dto[k] !== undefined) data[k] = dto[k] === '' ? null : dto[k];
    if ('status' in data) {
      // Stored the way every other writer stores it. A status that differs only in case passed
      // the booking pre-check (which normalises) and then failed its conditional write (which
      // does not), with "taken a moment ago" for a room nobody had taken.
      const status = feedStatusOf(data.status);
      if (!status || !STATUS_LADDER.includes(status)) throw new BadRequestException('Status must be available, reserved, booked or sold');
      data.status = status;
      // The edit says which status it was changed FROM. A dialog opened before a deal took the
      // room must not write the old status back over the hold - see `staleUnitEdit`.
      const stale = staleUnitEdit(cur.status, dto.expectedStatus);
      if (stale) throw new ConflictException(stale);
    }
    for (const k of ['priceTC', 'priceFQ', 'priceTQ'] as const) if (dto[k] !== undefined) data[k] = num(dto[k]);
    if (typeof dto.isPromo === 'boolean') data.isPromo = dto.isPromo;
    // Marked available by hand = nobody has it. The status used to be written and the link left.
    const released = 'status' in data && manualEditClearsLink(cur, data.status);
    if (released) data.bookingId = null;
    const priceChanged = ('priceTC' in data && data.priceTC !== cur.priceTC) || ('priceFQ' in data && data.priceFQ !== cur.priceFQ) || ('priceTQ' in data && data.priceTQ !== cur.priceTQ);
    const updated = await this.prisma.unit.update({ where: { id }, data });
    // One History row per edit, with the fields that changed (owner, 2026-12-01). A release - the
    // only way a sold room goes back on the market - says so in the same row.
    const diff = auditChanges(cur as unknown as Record<string, unknown>, updated as unknown as Record<string, unknown>, UNIT_FIELDS, unitLabel(cur));
    if (released || diff.changes.length) {
      recordAudit(this.audit, changedBy, 'update', UNIT_ENTITY, id, {
        ...diff,
        ...(released ? { released: true, fromStatus: cur.status, fromBookingId: cur.bookingId } : {}),
      });
    }
    if (priceChanged) {
      await this.prisma.unitPriceHistory.create({ data: { unitId: id, priceTC: updated.priceTC, priceFQ: updated.priceFQ, priceTQ: updated.priceTQ, changedBy: changedBy ?? null, source: 'edit' } }).catch(() => {});
    }
    return updated;
  }

  async deleteUnit(id: string, userId?: string) {
    await this.prisma.unitPriceHistory.deleteMany({ where: { unitId: id } }).catch(() => {});
    const row = await this.prisma.unit.delete({ where: { id } });
    recordAudit(this.audit, userId, 'delete', UNIT_ENTITY, id, {
      before: { ...unitLabel(row), ...auditSnapshot(row as unknown as Record<string, unknown>, ['status', 'priceTC']) },
    });
    return row;
  }

  async unitPriceHistory(id: string) {
    return this.prisma.unitPriceHistory.findMany({ where: { unitId: id }, orderBy: { createdAt: 'desc' }, take: 100 });
  }

  async bulkImportUnits(rows: Record<string, unknown>[], changedBy?: string) {
    let created = 0, updated = 0, priceChanges = 0, statusKept = 0;
    const num = (v: unknown) => {
      if (v == null || v === '' || v === '-') return null;
      const n = Number(String(v).replace(/[,\s]/g, ''));   // "2,574,000.00" → 2574000
      return Number.isFinite(n) ? n : null;
    };
    for (const r of rows) {
      const project = String(r.project || '').trim();
      const room = String(r.room || '').trim();
      if (!project || !room) continue;
      const data = {
        building: (r.building as string) || null, floor: (r.floor as string) ? String(r.floor) : null,
        roomType: (r.roomType as string) || null,
        size: r.size != null ? String(r.size) : null, view: (r.view as string) || null,
        priceTC: num(r.priceTC), priceFQ: num(r.priceFQ), priceTQ: num(r.priceTQ),
        furniture: (r.furniture as string) || null,
        note: (r.note as string) || null,
      };
      // A sheet with no Status column says nothing about status, and must not reset every room
      // to available. A Status column with an empty cell is the sheet saying "available", as it
      // always was.
      const incoming = r.status == null ? null : feedStatusOf(r.status) ?? AVAILABLE_STATUS;
      const ex = await this.prisma.unit.findUnique({ where: { project_room: { project, room } } });
      if (ex) {
        const priceChanged = ex.priceTC !== data.priceTC || ex.priceFQ !== data.priceFQ || ex.priceTQ !== data.priceTQ;
        // A unit a deal holds is not put back on the list by a sheet that does not know about
        // the deal. See `feedUnitWrite`.
        // Written against the unit as it is at the moment of writing, not as it was read - see
        // `applyFeedRow`. Without the hold service (bare unit tests) the old read-then-write.
        if (this.unitHold) {
          if ((await this.unitHold.applyFeedRow(ex, incoming, data)).kept) statusKept++;
        } else {
          const write = feedUnitWrite(ex, incoming, true);
          if (write.kept) statusKept++;
          await this.prisma.unit.update({ where: { id: ex.id }, data: { ...data, ...write.data } });
        }
        if (priceChanged) {
          await this.prisma.unitPriceHistory.create({
            data: { unitId: ex.id, priceTC: data.priceTC, priceFQ: data.priceFQ, priceTQ: data.priceTQ, changedBy: changedBy ?? null, source: 'import' },
          }).catch(() => {});
          priceChanges++;
        }
        updated++;
      } else {
        const u = await this.prisma.unit.create({ data: { project, room, ...data, ...feedUnitWrite(null, incoming, true).data } });
        await this.prisma.unitPriceHistory.create({
          data: { unitId: u.id, priceTC: data.priceTC, priceFQ: data.priceFQ, priceTQ: data.priceTQ, changedBy: changedBy ?? null, source: 'import' },
        }).catch(() => {});
        created++;
      }
    }
    // one History row for the whole sheet, not one per room
    if (rows.length) {
      recordAudit(this.audit, changedBy, 'create', PRICE_LIST_IMPORT_ENTITY, undefined, {
        via: 'sheet_import', created, updated, priceChanges, statusKept, total: rows.length,
        note: `${created} created, ${updated} updated, ${priceChanges} price changes`,
      });
    }
    return { created, updated, priceChanges, statusKept };
  }

  /**
   * How many deals are at each stage, for the chips above the list. It counted every row in the
   * table — deleted deals, imported history and deals from before the start date included — so a
   * chip disagreed with the list under it. Now it counts the list's own deals, in the dates chosen;
   * only the stage is left open, since that is what it splits by.
   */
  async summary(user: RequestUser, params: Omit<BookingListQuery, 'status'> = {}) {
    const where = bookingListWhere(await this.listFilter({
      from: params.from, to: params.to, viewedFrom: params.viewedFrom, viewedTo: params.viewedTo, project: params.project, sellers: params.sellers,
    }), await this.startDate());
    const inSight = await this.bookingsInSight(user);
    if (inSight) andAlso(where, inSight);
    const grouped = await this.prisma.booking.groupBy({ by: ['status'], where, _count: { _all: true } });
    const map: Record<string, number> = {};
    for (const g of grouped) map[g.status] = g._count._all;
    return map;
  }
}
