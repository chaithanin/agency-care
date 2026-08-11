import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PhotoPhase, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService, UploadFile } from '../storage/storage.service';
import { isPlanExemptPosition, isSupportManagerPosition } from '../common/positions';
import { RequestUser } from '../common/current-user.decorator';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { CheckinDto, CreatePlanDto, ReportDto, UpdatePlanStatusDto } from './dto/visit.dto';

// ระยะทาง 2 พิกัด (เมตร) — Haversine
function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

@Injectable()
export class VisitService {
  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private storage: StorageService,
    private realtime: RealtimeGateway,
  ) {}

  // รัศมี 3 ระดับ: ≤pass ผ่าน, ≤warn แจ้งเตือน, >warn ไม่อนุญาต
  private get passRadius(): number {
    return Number(this.config.get('CHECKIN_PASS_RADIUS_METERS', 100));
  }
  private get warnRadius(): number {
    return Number(this.config.get('CHECKIN_WARN_RADIUS_METERS', 300));
  }

  // หา employee ของ user ที่ login (เซลส์)
  private async requireEmployee(userId: string) {
    const emp = await this.prisma.employee.findUnique({ where: { userId } });
    if (!emp) throw new ForbiddenException('This account is not linked to a sales employee');
    return emp;
  }

  // manager/admin ทำ check-in/checkout/complete แทนได้ (role switcher เป็น UI-only ใช้ role ถาวรด้วย)
  private isElevated(user: RequestUser): boolean {
    const roles = ['manager', 'admin', 'super_admin'];
    return roles.includes(user.role) || roles.includes(user.activeRole);
  }

  // เขียน audit log (create/update/delete ของแผน) — fire-and-forget, ห้าม throw ให้ธุรกิจพัง
  private async auditPlan(
    userId: string | undefined, action: 'create' | 'update' | 'delete', entityId: string, metadata?: Record<string, unknown>,
  ) {
    await this.prisma.auditLog.create({
      data: { userId, action, entity: 'visit_plan', entityId, metadata: (metadata ?? undefined) as never },
    }).catch(() => {});
  }

  // ลบแผน — เฉพาะ manager/super_admin/admin หรือ position=agency_support_manager (ลบได้ทั้ง closer/sales)
  async deletePlan(user: RequestUser, id: string) {
    const role = user.role as string;
    let allowed = ['manager', 'super_admin', 'admin'].includes(role);
    if (!allowed) {
      const emp = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { position: true } });
      allowed = isSupportManagerPosition(emp?.position);
    }
    if (!allowed) throw new ForbiddenException('Only Agency Manager and above can delete plans');
    const plan = await this.prisma.visitPlan.findUnique({
      where: { id },
      select: { id: true, agencyId: true, employeeId: true, actionType: true, planDate: true, status: true, agency: { select: { name: true } }, employee: { select: { name: true } } },
    });
    if (!plan) throw new NotFoundException('Plan not found');
    await this.prisma.visitPlan.delete({ where: { id } }); // cascade ลบ checkin/report/photo ด้วย
    await this.auditPlan(user.id, 'delete', id, {
      before: { agency: plan.agency?.name, employee: plan.employee?.name, actionType: plan.actionType, planDate: plan.planDate?.toISOString().slice(0, 10), status: plan.status },
    });
    this.realtime.emitChange('plans', { agencyId: plan.agencyId });
    return { ok: true };
  }

  // ---- Visit Plans ----
  async createPlan(dto: CreatePlanDto, userId?: string) {
    const [agency, employee] = await Promise.all([
      this.prisma.agency.findUnique({ where: { id: dto.agencyId } }),
      this.prisma.employee.findUnique({ where: { id: dto.employeeId } }),
    ]);
    if (!agency) throw new NotFoundException('Agency not found');
    if (!employee) throw new NotFoundException('Employee not found');
    const pendingWarning = await this.checkPendingReports(dto.employeeId); // ⭐ เฟส 2 — เตือน report ค้าง (ไม่บล็อก)

    const baseData = {
      agencyId: dto.agencyId,
      employeeId: dto.employeeId,
      note: dto.note,
      actionType: dto.actionType,
      customerType: dto.customerType,
      requestDetails: dto.requestDetails,
      priority: dto.priority ?? 'medium',
      isRecurring: dto.isRecurring ?? false,
      recurringFreq: dto.recurringFreq,
      recurringUntil: dto.recurringUntil ? new Date(dto.recurringUntil) : undefined,
    };

    if (!dto.isRecurring || !dto.recurringFreq || !dto.recurringUntil) {
      const plan = await this.prisma.visitPlan.create({
        data: { ...baseData, planDate: new Date(dto.planDate) },
      });
      await this.auditPlan(userId, 'create', plan.id, { after: { agency: agency.name, employee: employee.name, actionType: dto.actionType, planDate: dto.planDate } });
      this.realtime.emitChange('plans', { agencyId: dto.agencyId });
      return { ...plan, pendingWarning };
    }

    // Build recurring dates
    const dates: Date[] = [];
    const until = new Date(dto.recurringUntil);
    let cur = new Date(dto.planDate);
    while (cur <= until) {
      dates.push(new Date(cur));
      if (dto.recurringFreq === 'weekly') cur.setDate(cur.getDate() + 7);
      else cur.setMonth(cur.getMonth() + 1); // monthly
    }

    await this.prisma.visitPlan.createMany({
      data: dates.map((d) => ({ ...baseData, planDate: d })),
      skipDuplicates: true,
    });
    await this.auditPlan(userId, 'create', dto.agencyId, { after: { agency: agency.name, employee: employee.name, actionType: dto.actionType, recurring: true, count: dates.length } });
    this.realtime.emitChange('plans', { agencyId: dto.agencyId });
    return { created: dates.length, pendingWarning };
  }

  // Bulk create — หลาย agency วันเดียวกัน
  async bulkCreate(dto: {
    agencyIds: string[];
    employeeId: string;
    planDate: string;
    actionType?: string;
    requestDetails?: string;
    priority?: string;
    note?: string;
  }, userId?: string) {
    if (!dto.agencyIds?.length) return { created: 0 };
    if (!dto.employeeId) throw new BadRequestException('Please select a seller');
    const pendingWarning = await this.checkPendingReports(dto.employeeId); // ⭐ เฟส 2 — เตือน report ค้าง (ไม่บล็อก)
    const dateStr = dto.planDate || (dto as { date?: string }).date;
    const planDate = dateStr ? new Date(dateStr) : new Date(NaN);
    if (isNaN(planDate.getTime())) throw new BadRequestException('Please provide a valid date');
    const result = await this.prisma.visitPlan.createMany({
      data: dto.agencyIds.map((agencyId) => ({
        agencyId,
        employeeId: dto.employeeId,
        planDate,
        actionType: dto.actionType ?? 'visit',
        requestDetails: dto.requestDetails,
        priority: dto.priority ?? 'medium',
        note: dto.note,
        isRecurring: false,
      })),
      skipDuplicates: true,
    });
    await this.auditPlan(userId, 'create', dto.employeeId, { after: { employeeId: dto.employeeId, agencyCount: dto.agencyIds.length, planDate: dto.planDate, actionType: dto.actionType ?? 'visit', created: result.count } });
    this.realtime.emitChange('plans', { employeeId: dto.employeeId });
    return { created: result.count, pendingWarning };
  }

  // list ตามช่วงวัน/เซลส์ — admin เห็นหมด, sales เห็นเฉพาะตัวเอง
  async listPlans(user: RequestUser, params: { date?: string; from?: string; to?: string; employeeId?: string; actionType?: string; status?: string }) {
    const where: Prisma.VisitPlanWhereInput = {};

    if (user.activeRole === 'sales') {
      const emp = await this.requireEmployee(user.id);
      where.employeeId = emp.id;
    } else if (user.activeRole === 'closer') {
      // closer เห็นเฉพาะทีมตัวเอง (ถ้าไม่มีทีม → เฉพาะตัวเอง) — เจาะรายคนในทีมได้ผ่าน employeeId
      const emp = await this.requireEmployee(user.id);
      if (params.employeeId) where.employeeId = params.employeeId;
      else if (emp.teamId) where.employee = { teamId: emp.teamId };
      else where.employeeId = emp.id;
    } else if (params.employeeId) {
      where.employeeId = params.employeeId;
    }

    if (params.date) {
      where.planDate = new Date(params.date);
    } else if (params.from || params.to) {
      where.planDate = {};
      if (params.from) (where.planDate as Prisma.DateTimeFilter).gte = new Date(params.from);
      if (params.to) (where.planDate as Prisma.DateTimeFilter).lte = new Date(params.to);
    }
    if (params.actionType) where.actionType = params.actionType;
    if (params.status) where.status = params.status as any;

    return this.prisma.visitPlan.findMany({
      where,
      orderBy: [{ planDate: 'asc' }, { createdAt: 'asc' }],
      include: {
        agency: { select: { id: true, code: true, name: true, phone: true, latitude: true, longitude: true, zone: true } },
        employee: { select: { id: true, code: true, name: true } },
        checkin: { select: { id: true, checkinAt: true, withinRadius: true, distanceMeters: true } },
        report: { select: { id: true, summary: true } },
      },
    });
  }

  async getPlan(user: RequestUser, id: string) {
    const plan = await this.prisma.visitPlan.findUnique({
      where: { id },
      include: {
        agency: true,
        employee: { select: { id: true, code: true, name: true } },
        checkin: { include: { photos: true } },
        report: true,
        workPhotos: { orderBy: { takenAt: 'asc' } },
      },
    });
    if (!plan) throw new NotFoundException('Visit plan not found');
    if (user.activeRole === 'sales') {
      const emp = await this.requireEmployee(user.id);
      if (plan.employeeId !== emp.id) throw new ForbiddenException('This is not your task');
    }
    return plan;
  }

  async updateStatus(user: RequestUser, id: string, dto: UpdatePlanStatusDto) {
    const plan = await this.getPlan(user, id);
    // (ยกเลิกเงื่อนไข check-in + photo — ปิดงานได้เลย)
    const updated = await this.prisma.visitPlan.update({
      where: { id: plan.id },
      data: { status: dto.status, note: dto.note ?? plan.note },
    });
    await this.auditPlan(user.id, 'update', plan.id, { changes: ['status'], before: { status: plan.status }, after: { status: dto.status } });
    this.realtime.emitChange('visits', { planId: plan.id, status: dto.status });
    return updated;
  }

  // ---- เลื่อนการเข้าพบ (พร้อมเหตุผล) ----
  async reschedule(user: RequestUser, id: string, dto: import('./dto/visit.dto').RescheduleDto) {
    const plan = await this.getPlan(user, id);
    if (plan.checkin) throw new BadRequestException('Already visited — cannot reschedule');
    const stamp = `[Rescheduled ${new Date().toISOString().slice(0, 10)}] ${dto.reason}`;
    const note = plan.note ? `${plan.note}\n${stamp}` : stamp;
    const updated = await this.prisma.visitPlan.update({
      where: { id: plan.id },
      data: {
        note,
        // มีวันใหม่ = เลื่อนไปวันนั้น (pending), ไม่มี = postponed
        ...(dto.newDate ? { planDate: new Date(dto.newDate), status: 'pending' } : { status: 'postponed' }),
      },
    });
    await this.auditPlan(user.id, 'update', plan.id, { changes: ['reschedule'], reason: dto.reason, newDate: dto.newDate ?? null });
    return updated;
  }

  // ---- อัปโหลดรูปการทำงาน (ไม่ต้อง check-in) ----
  async addWorkPhoto(
    user: RequestUser,
    planId: string,
    file: UploadFile,
    caption?: string,
    coords?: { latitude?: number; longitude?: number },
  ) {
    const plan = await this.getPlan(user, planId);
    const url = await this.storage.save(file);
    return this.prisma.visitWorkPhoto.create({
      data: { visitPlanId: plan.id, url, caption, latitude: coords?.latitude, longitude: coords?.longitude },
    });
  }

  // ---- Check-in (GPS 3 ระดับ + กันปลอม) ----
  async checkin(
    user: RequestUser,
    planId: string,
    dto: CheckinDto,
    meta?: { ip?: string; userAgent?: string },
  ) {
    const elevated = this.isElevated(user);
    const emp = await this.prisma.employee.findUnique({ where: { userId: user.id } });
    if (!emp && !elevated) throw new ForbiddenException('This account is not linked to a sales employee');
    const plan = await this.prisma.visitPlan.findUnique({
      where: { id: planId },
      include: { agency: true, checkin: true },
    });
    if (!plan) throw new NotFoundException('Visit plan not found');
    if (emp && plan.employeeId !== emp.id && !elevated) throw new ForbiddenException('This is not your task');
    // manager ที่ไม่มี employee ของตัวเอง → บันทึกในนามเซลเจ้าของงาน
    const actingEmpId = emp?.id ?? plan.employeeId;
    if (plan.checkin) throw new BadRequestException('This plan is already checked in');

    // กันเช็กอินซ้ำร้านเดิมในวันเดียวกัน
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const dup = await this.prisma.visitCheckin.findFirst({
      where: {
        employeeId: actingEmpId,
        checkinAt: { gte: startOfDay },
        visitPlan: { agencyId: plan.agencyId },
      },
    });
    if (dup) throw new BadRequestException('You already checked in to this agency today');

    // GPS ไม่บังคับแล้ว — คำนวณระยะเฉพาะเมื่อมีพิกัดครบทั้งฝั่ง user และ agency
    const hasGps = dto.latitude != null && dto.longitude != null;
    const hasAgencyGps = plan.agency.latitude != null && plan.agency.longitude != null;
    let dist: number | null = null;
    let gpsStatus: 'in_area' | 'near' | 'out' | 'no_gps' = 'no_gps';
    if (hasGps && hasAgencyGps) {
      dist = distanceMeters(dto.latitude!, dto.longitude!, plan.agency.latitude!, plan.agency.longitude!);
      gpsStatus = dist <= this.passRadius ? 'in_area' : dist <= this.warnRadius ? 'near' : 'out';
    }
    // ไม่บล็อกการเช็คอินนอกรัศมี/ไม่มี GPS — บันทึกความจริงแล้วให้ manager ตรวจ

    const checkin = await this.prisma.visitCheckin.create({
      data: {
        visitPlanId: plan.id,
        employeeId: actingEmpId,
        latitude: dto.latitude ?? null,
        longitude: dto.longitude ?? null,
        distanceMeters: dist,
        withinRadius: gpsStatus === 'in_area' || gpsStatus === 'no_gps',
        gpsStatus,
        accuracyMeters: dto.accuracy,
        isMockGps: dto.isMock ?? false,
        contactName: dto.contactName,
        contactPosition: dto.contactPosition,
        contactPhone: dto.contactPhone,
        deviceInfo: meta?.userAgent?.slice(0, 300),
        ipAddress: meta?.ip,
      },
    });
    await this.prisma.visitPlan.update({ where: { id: plan.id }, data: { status: 'done' } });
    await this.auditPlan(user.id, 'update', plan.id, { changes: ['checkin'], gpsStatus, distanceMeters: dist, agencyId: plan.agencyId });
    this.realtime.emitChange('visits', { planId: plan.id, agencyId: plan.agencyId });
    const warn = gpsStatus === 'near' ? ' (⚠️ nearby, outside the accurate radius)'
      : gpsStatus === 'out' ? ` (⚠️ over ${this.warnRadius} m away — flagged for manager review)` : '';
    const mockWarn = dto.isMock ? ' ⚠️ Fake GPS signal detected' : '';
    const where = dist != null ? ` (${dist} m away)` : ' (no GPS)';
    return { ...checkin, message: `Check-in successful${where}${warn}${mockWarn}` };
  }

  // ---- Mandatory Report gate (เฟส 1) — ต้องกรอก report ครบก่อน Complete/Check-out ----
  // ฟิลด์บังคับ: Meeting Summary, Conversation, Result(outcome), Next Action, Photo, GPS check-in
  static readonly REPORT_GATE_ON = process.env.VISIT_REPORT_GATE !== 'off'; // kill switch ผ่าน env

  async reportStatus(planId: string) {
    const plan = await this.prisma.visitPlan.findUnique({
      where: { id: planId },
      include: {
        report: { select: { summary: true, conversation: true } },
        checkin: { select: { id: true, latitude: true, longitude: true, photos: { select: { id: true } } } },
        workPhotos: { select: { id: true } },
      },
    });
    if (!plan) throw new NotFoundException('Plan not found');
    // Conversation ผ่านได้ทั้งช่องใน report หรือมี ConversationLog อย่างน้อย 1 รายการ
    const convCount = await this.prisma.conversationLog.count({ where: { visitPlanId: planId } }).catch(() => 0);
    // Photo (กล้อง) + GPS (โลเคชั่น) ไม่บังคับแล้ว — เหลือเฉพาะฟิลด์เนื้อหา
    const items = [
      { key: 'summary', label: 'Meeting Summary', ok: !!plan.report?.summary?.trim() },
      { key: 'conversation', label: 'Conversation', ok: !!plan.report?.conversation?.trim() || convCount > 0 },
      { key: 'result', label: 'Result (Outcome)', ok: !!plan.outcome },
      { key: 'nextAction', label: 'Next Action', ok: !!plan.nextActionType },
    ];
    const missing = items.filter((i) => !i.ok).map((i) => i.label);
    return { enforced: VisitService.REPORT_GATE_ON, complete: missing.length === 0, items, missing };
  }

  private async assertReportComplete(planId: string) {
    if (!VisitService.REPORT_GATE_ON) return;
    const st = await this.reportStatus(planId);
    if (!st.complete) {
      throw new BadRequestException({
        code: 'REPORT_INCOMPLETE',
        message: `Please complete the report first — missing: ${st.missing.join(', ')}`,
        missing: st.missing,
      });
    }
  }

  // ── Compliance Engine (เฟส 2) — Pending Report + Plan Validation ──────────
  // โหมด gate: warn (ค่าเริ่มต้น — เตือนแต่สร้างแผนได้) | block (บล็อกเหมือนเดิม) | off (ไม่ตรวจเลย)
  static readonly PLAN_GATE_MODE = (process.env.VISIT_PLAN_GATE || 'warn').toLowerCase();
  static readonly PENDING_WINDOW_DAYS = Number(process.env.VISIT_PENDING_DAYS || 7); // นับ report ค้างย้อนหลังกี่วัน

  /** รายการ report ค้างของพนักงาน (เยี่ยมแล้ว/check-in แล้วแต่ report ไม่ครบ) ในช่วง N วันล่าสุด */
  async pendingReports(employeeId: string, days = VisitService.PENDING_WINDOW_DAYS) {
    const since = new Date();
    since.setDate(since.getDate() - days);
    const plans = await this.prisma.visitPlan.findMany({
      where: {
        employeeId,
        planDate: { gte: new Date(since.toISOString().slice(0, 10)) },
        checkin: { isNot: null },
        status: { notIn: ['cancelled', 'rescheduled'] },
      },
      include: {
        report: { select: { summary: true, conversation: true } },
        checkin: { select: { latitude: true, longitude: true, photos: { select: { id: true } } } },
        workPhotos: { select: { id: true } },
        agency: { select: { name: true } },
      },
      orderBy: { planDate: 'desc' },
      take: 300,
    });
    if (!plans.length) return [];
    const ids = plans.map((p) => p.id);
    const convGroups = await this.prisma.conversationLog.groupBy({ by: ['visitPlanId'], where: { visitPlanId: { in: ids } }, _count: { _all: true } }).catch(() => [] as any[]);
    const convMap = new Map<string, number>(convGroups.map((g: any) => [g.visitPlanId, g._count._all]));

    const pending: { planId: string; agency: string; planDate: Date; missing: string[] }[] = [];
    for (const p of plans) {
      const missing: string[] = [];
      if (!p.report?.summary?.trim()) missing.push('Meeting Summary');
      if (!p.report?.conversation?.trim() && !(convMap.get(p.id) ?? 0)) missing.push('Conversation');
      if (!p.outcome) missing.push('Result');
      if (!p.nextActionType) missing.push('Next Action');
      // Photo/GPS ไม่บังคับแล้ว
      if (missing.length) pending.push({ planId: p.id, agency: p.agency.name, planDate: p.planDate, missing });
    }
    return pending;
  }

  /**
   * ตรวจ report ค้าง (เฟส 2 สเปก C)
   *  - warn  (ค่าเริ่มต้น) → คืน payload ไว้เตือน แต่ยังสร้างแผนได้
   *  - block → โยน error บล็อกการสร้างแผน (พฤติกรรมเดิม)
   *  - off   → ไม่ตรวจเลย
   */
  private async checkPendingReports(employeeId: string) {
    const mode = VisitService.PLAN_GATE_MODE;
    if (mode === 'off') return null;
    // Businessman ไม่อยู่ใต้กฎเรื่องแผนงาน — ไม่ตรวจ ไม่เตือน
    const emp = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: { position: true } });
    if (isPlanExemptPosition(emp?.position)) return null;
    const pending = await this.pendingReports(employeeId);
    if (!pending.length) return null;
    const payload = {
      code: 'PENDING_REPORTS',
      message: `You have ${pending.length} pending report(s). Please complete them.`,
      pending: pending.map((p) => ({ planId: p.planId, agency: p.agency, missing: p.missing })),
    };
    if (mode === 'block') {
      throw new BadRequestException({ ...payload, message: `${payload.message.replace(/\.$/, '')} before creating a new plan.` });
    }
    return payload; // soft warning
  }

  /** compliance ของ user ปัจจุบัน (หรือ employeeId ที่ manager ระบุ) */
  async complianceForUser(user: RequestUser, employeeId?: string) {
    const empId = employeeId || (await this.requireEmployee(user.id)).id;
    return this.compliance(empId);
  }
  async pendingReportsForUser(user: RequestUser, employeeId?: string) {
    const empId = employeeId || (await this.requireEmployee(user.id)).id;
    return this.pendingReports(empId);
  }

  // ── Visit Summary Report (เฟส 4) ──
  async summaryReport(user: RequestUser, f: { from?: string; to?: string; employeeId?: string; agencyId?: string; result?: string; q?: string }) {
    const roleFilter = await this.buildRoleFilter(user);
    // แสดงงานที่วางแผนไว้ทั้งหมด (ไม่บังคับว่าต้อง check-in แล้ว) เพื่อให้เห็นงานประจำวัน
    // ฟิลด์ที่มาจากการเยี่ยม/รายงานจะเติมให้เมื่อมีข้อมูล
    const where: any = { ...roleFilter, status: { notIn: ['cancelled'] } };
    if (f.from || f.to) {
      where.planDate = {};
      if (f.from) where.planDate.gte = new Date(f.from);
      if (f.to) where.planDate.lte = new Date(`${f.to}T23:59:59`);
    }
    if (f.employeeId) where.employeeId = f.employeeId;
    if (f.agencyId) where.agencyId = f.agencyId;
    if (f.result) where.outcome = f.result;

    const plans = await this.prisma.visitPlan.findMany({
      where,
      include: {
        agency: { select: { id: true, name: true, code: true } },
        employee: { select: { name: true } },
        checkin: { select: { checkinAt: true, checkOutAt: true, contactName: true } },
        report: { select: { summary: true, conversation: true, actionPlan: true, interestLevel: true, newLeads: true, nextVisitDate: true, purposes: true } },
      },
      orderBy: { planDate: 'desc' },
      take: 2000,
    });

    let rows = plans.map((p) => ({
      planId: p.id,
      visitDate: p.checkin?.checkinAt ?? p.planDate,
      agency: p.agency.name,
      agencyCode: p.agency.code,
      sales: p.employee.name,
      contact: p.checkin?.contactName ?? null,
      purpose: (p.report?.purposes ?? []).join(', ') || p.actionType || null,
      conversationSummary: p.report?.summary ?? null,
      conversation: p.report?.conversation ?? null,
      result: p.outcome ?? null,
      nextAction: p.nextActionType ?? null,
      followUpDate: p.nextActionAt ?? p.report?.nextVisitDate ?? null,
      interestLevel: p.report?.interestLevel ?? null,
      newLeads: p.report?.newLeads ?? 0,
    }));
    if (f.q) {
      const q = f.q.toLowerCase();
      rows = rows.filter((r) => [r.agency, r.sales, r.conversationSummary, r.contact, r.purpose].some((v) => (v ?? '').toLowerCase().includes(q)));
    }
    return { total: rows.length, rows };
  }

  /** Dashboard KPI (เฟส 4) — Planned vs Completed, Pending Reports, No Plan, Completion % */
  async complianceKpi(user: RequestUser, date?: string) {
    const roleFilter = await this.buildRoleFilter(user);
    const day = date ? new Date(date) : new Date();
    const planDate = new Date(day.toISOString().slice(0, 10));

    const todayPlans = await this.prisma.visitPlan.findMany({
      where: { ...roleFilter, planDate },
      include: {
        report: { select: { summary: true, conversation: true } },
        checkin: { select: { latitude: true, photos: { select: { id: true } } } },
        workPhotos: { select: { id: true } },
      },
    });
    const visited = todayPlans.filter((p) => p.checkin);
    const isComplete = (p: (typeof todayPlans)[number]) =>
      // Photo/GPS ไม่บังคับแล้ว — นับครบเมื่อมีเนื้อหา report
      !!p.report?.summary?.trim() && !!p.outcome && !!p.nextActionType;
    const completed = visited.filter(isComplete).length;
    const plansWithoutReport = visited.length - completed;

    // สรุปข้ามทีม: ใครยังไม่มีแผน / มี report ค้าง
    const sales = await this.prisma.employee.findMany({
      where: { isActive: true, userId: { not: null }, position: { in: ['sales', 'closer'] as never } },
      select: { id: true },
    });
    let noPlan = 0, pendingTotal = 0;
    for (const s of sales) {
      const has = await this.prisma.visitPlan.count({ where: { employeeId: s.id, planDate } });
      if (!has) noPlan++;
      pendingTotal += (await this.pendingReports(s.id)).length;
    }

    return {
      date: planDate.toISOString().slice(0, 10),
      todayPlan: todayPlans.length,
      completed,
      pendingReports: pendingTotal,
      noPlanToday: noPlan,
      plansWithoutReport,
      reportCompletionPct: visited.length ? Math.round((completed / visited.length) * 100) : 100,
    };
  }

  /** Compliance summary — ใช้ในหน้า dashboard + notification */
  async compliance(employeeId: string) {
    const since = new Date();
    since.setDate(since.getDate() - VisitService.PENDING_WINDOW_DAYS);
    const [visited, pending] = await Promise.all([
      this.prisma.visitPlan.count({
        where: {
          employeeId,
          planDate: { gte: new Date(since.toISOString().slice(0, 10)) },
          checkin: { isNot: null },
          status: { notIn: ['cancelled', 'rescheduled'] },
        },
      }),
      this.pendingReports(employeeId),
    ]);
    const completed = Math.max(0, visited - pending.length);
    const score = visited > 0 ? Math.round((completed / visited) * 100) : 100;
    return { windowDays: VisitService.PENDING_WINDOW_DAYS, visited, reported: completed, pendingCount: pending.length, complianceScore: score, pending };
  }

  // ---- Check-out (= Complete Activity; ต้องมี report ครบ) ----
  async checkout(user: RequestUser, checkinId: string) {
    const checkin = await this.prisma.visitCheckin.findUnique({ where: { id: checkinId } });
    if (!checkin) throw new NotFoundException('Check-in not found');
    if (!this.isElevated(user)) {
      const emp = await this.requireEmployee(user.id);
      if (checkin.employeeId !== emp.id) throw new ForbiddenException('This is not your task');
    }
    if (checkin.checkOutAt) throw new BadRequestException('Already checked out');
    await this.assertReportComplete(checkin.visitPlanId); // ⭐ gate
    const now = new Date();
    const minutes = Math.max(1, Math.round((now.getTime() - checkin.checkinAt.getTime()) / 60000));
    return this.prisma.visitCheckin.update({
      where: { id: checkinId },
      data: { checkOutAt: now, durationMinutes: minutes },
    });
  }

  async getPlanById(id: string) {
    return this.prisma.visitPlan.findUnique({ where: { id }, select: { id: true, agencyId: true, employeeId: true } });
  }

  async sendThankYouReminder(planId: string, employeeId: string, agencyId: string, line: { pushText: (to: string, text: string) => Promise<boolean>; enabled: boolean }) {
    const [emp, agency] = await Promise.all([
      this.prisma.employee.findUnique({ where: { id: employeeId }, select: { name: true, lineUserId: true } }),
      this.prisma.agency.findUnique({ where: { id: agencyId }, select: { name: true, ownerName: true, managerName: true, phone: true } }),
    ]);
    if (!emp?.lineUserId || !agency) return;
    const contact = agency.managerName ?? agency.ownerName ?? 'คุณ';
    const text = [
      `✅ ออกจากงาน ${agency.name} แล้ว`,
      ``,
      `📱 ข้อความขอบคุณ (ส่งต่อให้ลูกค้า):`,
      `สวัสดีครับ ${contact}`,
      `ขอบคุณที่ให้เวลาพบปะวันนี้นะครับ`,
      `หากมีข้อสงสัยหรือต้องการข้อมูลเพิ่มเติม`,
      `ติดต่อได้เลยครับ 🙏`,
    ].join('\n');
    if (line.enabled) await line.pushText(emp.lineUserId, text);
  }

  // ---- Smart Replacement — หาร้านทดแทนใกล้เคียงเมื่อ reschedule ─────────
  async getSuggestions(user: RequestUser, planId: string, limit = 10) {
    const plan = await this.prisma.visitPlan.findUnique({
      where: { id: planId },
      include: {
        agency: { select: { id: true, latitude: true, longitude: true } },
      },
    });
    if (!plan) throw new NotFoundException('Plan not found');

    const refLat = plan.agency.latitude;
    const refLng = plan.agency.longitude;

    // หา agencies ที่ employee นี้ดูแลอยู่ (isActive)
    const assigned = await this.prisma.agencyAssignment.findMany({
      where: { employeeId: plan.employeeId, isActive: true },
      select: { agencyId: true },
    });
    const assignedIds = assigned.map((a) => a.agencyId).filter((id) => id !== plan.agencyId);

    // หา agency ที่ยังไม่มีแผนวันนั้น (หรือ cancelled/rescheduled)
    const planDate = plan.planDate;
    const existingPlans = await this.prisma.visitPlan.findMany({
      where: {
        employeeId: plan.employeeId,
        planDate,
        status: { notIn: ['cancelled', 'rescheduled', 'postponed'] },
        agencyId: { in: assignedIds },
      },
      select: { agencyId: true },
    });
    const busyIds = new Set(existingPlans.map((p) => p.agencyId));
    const candidateIds = assignedIds.filter((id) => !busyIds.has(id));

    if (!candidateIds.length) return { suggestions: [] };

    const candidates = await this.prisma.agency.findMany({
      where: {
        id: { in: candidateIds },
        status: 'active',
        latitude: { not: null },
        longitude: { not: null },
      },
      select: {
        id: true, code: true, name: true, zone: true, tier: true,
        latitude: true, longitude: true, phone: true,
        assignments: { where: { isActive: true }, select: { employee: { select: { name: true } } } },
      },
    });

    // คำนวณระยะทาง แล้ว sort
    const withDist = candidates
      .map((a) => ({
        ...a,
        distanceMeters:
          refLat != null && refLng != null && a.latitude != null && a.longitude != null
            ? Math.round(distanceMeters(refLat, refLng, a.latitude!, a.longitude!))
            : null,
      }))
      .sort((a, b) => {
        if (a.distanceMeters == null) return 1;
        if (b.distanceMeters == null) return -1;
        return a.distanceMeters - b.distanceMeters;
      })
      .slice(0, limit);

    return { suggestions: withDist, planDate: planDate.toISOString().slice(0, 10) };
  }

  // ---- Call Confirm — โทรยืนยันนัดหมายวันก่อนเยี่ยม ─────────────────────
  async callConfirm(user: RequestUser, planId: string, dto: import('./dto/visit.dto').CallConfirmDto) {
    const plan = await this.getPlan(user, planId);
    if (plan.status === 'done') throw new BadRequestException('Already visited');
    if (plan.status === 'cancelled') throw new BadRequestException('This plan is already cancelled');

    let newStatus: string = plan.status;
    let rescheduledPlanId: string | null = null;

    if (dto.result === 'confirmed') {
      newStatus = 'confirmed';
    } else if (dto.result === 'rescheduled') {
      newStatus = 'rescheduled';
      // สร้างแผนใหม่สำหรับวันที่เลื่อนไป
      if (dto.rescheduledTo) {
        const newPlan = await this.prisma.visitPlan.create({
          data: {
            agencyId: plan.agencyId,
            employeeId: plan.employeeId,
            planDate: new Date(dto.rescheduledTo),
            status: 'pending',
            note: `Rescheduled from ${plan.planDate.toISOString().slice(0, 10)}`,
          },
        });
        rescheduledPlanId = newPlan.id;
      }
    } else if (dto.result === 'cancelled') {
      newStatus = 'cancelled';
    }
    // no_answer: status stays the same

    const updated = await this.prisma.visitPlan.update({
      where: { id: planId },
      data: {
        status: newStatus as any,
        callConfirmAt: new Date(),
        callConfirmResult: dto.result,
        callNote: dto.note,
        rescheduledTo: dto.rescheduledTo ? new Date(dto.rescheduledTo) : undefined,
      },
    });

    return { updated, rescheduledPlanId };
  }

  // ---- Contact (ผู้เข้าพบ) — อัปเดตหลัง check-in ได้ ----
  async setContact(
    user: RequestUser,
    checkinId: string,
    dto: { contactName?: string; contactPosition?: string; contactPhone?: string },
  ) {
    const emp = await this.requireEmployee(user.id);
    const checkin = await this.prisma.visitCheckin.findUnique({ where: { id: checkinId } });
    if (!checkin) throw new NotFoundException('Check-in not found');
    if (checkin.employeeId !== emp.id) throw new ForbiddenException('This is not your task');
    // Explicit field pick — inline body type is not stripped by the global whitelist.
    const data: { contactName?: string; contactPosition?: string; contactPhone?: string } = {};
    if (dto.contactName !== undefined) data.contactName = dto.contactName;
    if (dto.contactPosition !== undefined) data.contactPosition = dto.contactPosition;
    if (dto.contactPhone !== undefined) data.contactPhone = dto.contactPhone;
    return this.prisma.visitCheckin.update({ where: { id: checkinId }, data });
  }

  // ---- Follow-up tasks ----
  async createFollowUp(user: RequestUser, planId: string, dto: import('./dto/visit.dto').FollowUpDto) {
    const plan = await this.getPlan(user, planId);
    const emp = await this.prisma.employee.findUnique({ where: { userId: user.id } });
    return this.prisma.followUpTask.create({
      data: {
        agencyId: plan.agencyId,
        visitPlanId: plan.id,
        assigneeId: dto.assigneeId ?? plan.employeeId,
        createdById: emp?.id,
        title: dto.title,
        detail: dto.detail,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
      },
    });
  }

  async listFollowUps(planId: string) {
    return this.prisma.followUpTask.findMany({
      where: { visitPlanId: planId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async toggleFollowUp(user: RequestUser, taskId: string) {
    await this.requireEmployee(user.id);
    const t = await this.prisma.followUpTask.findUnique({ where: { id: taskId } });
    if (!t) throw new NotFoundException('Follow-up task not found');
    const done = t.status !== 'done';
    return this.prisma.followUpTask.update({
      where: { id: taskId },
      data: { status: done ? 'done' : 'open', doneAt: done ? new Date() : null },
    });
  }

  // ---- Photo ----
  async addPhoto(
    user: RequestUser,
    checkinId: string,
    file: UploadFile,
    phase: PhotoPhase,
    coords: { latitude?: number; longitude?: number },
  ) {
    const emp = await this.requireEmployee(user.id);
    const checkin = await this.prisma.visitCheckin.findUnique({ where: { id: checkinId } });
    if (!checkin) throw new NotFoundException('Check-in not found');
    if (checkin.employeeId !== emp.id) throw new ForbiddenException('This is not your task');

    // อัปโหลดขึ้น GCS (หรือ local ตอน dev) แล้วเก็บ url
    const url = await this.storage.save(file);

    return this.prisma.visitPhoto.create({
      data: {
        checkinId,
        url,
        phase,
        latitude: coords.latitude,
        longitude: coords.longitude,
      },
    });
  }

  // ---- Report ----
  async submitReport(user: RequestUser, planId: string, dto: ReportDto) {
    const plan = await this.getPlan(user, planId);
    const data = {
      purposes: dto.purposes,
      visitType: dto.visitType,
      summary: dto.summary,
      conversation: dto.conversation,
      problems: dto.problems,
      actionPlan: dto.actionPlan,
      interestLevel: dto.interestLevel,
      newLeads: dto.newLeads,
      nextVisitDate: dto.nextVisitDate ? new Date(dto.nextVisitDate) : undefined,
    };
    return this.prisma.visitReport.upsert({
      where: { visitPlanId: plan.id },
      create: { visitPlanId: plan.id, ...data },
      update: data,
    });
  }

  // ---- Site Visit Report Dashboard ----
  async reportDashboard(user: RequestUser, date?: string) {
    const targetDate = date ? new Date(date) : new Date();
    const planDate = new Date(targetDate.toISOString().slice(0, 10));

    const roleFilter = await this.buildRoleFilter(user);

    const plans = await this.prisma.visitPlan.findMany({
      where: { planDate, ...roleFilter },
      include: {
        checkin: { select: { withinRadius: true, photos: { select: { id: true } } } },
      },
    });

    const ACTIVE = ['pending', 'waiting_confirmation', 'confirmed', 'on_route'];
    return {
      scheduled: plans.length,
      completed: plans.filter((p) => p.status === 'done').length,
      confirmed: plans.filter((p) => p.status === 'confirmed').length,
      overdue: plans.filter((p) => ACTIVE.includes(p.status) && p.status !== 'confirmed').length,
      cancelled: plans.filter((p) => p.status === 'cancelled').length,
      checkinSuccess: plans.filter((p) => p.checkin?.withinRadius).length,
      photosUploaded: plans.reduce((s, p) => s + (p.checkin?.photos.length ?? 0), 0),
    };
  }

  // ---- Site Visit Report List ----
  async getReportList(
    user: RequestUser,
    params: {
      from?: string; to?: string; date?: string;
      employeeId?: string; agencyId?: string; status?: string;
      province?: string; agencyLevel?: string; agencyType?: string;
      closerId?: string;
    },
  ) {
    const roleFilter = await this.buildRoleFilter(user);
    const where: Prisma.VisitPlanWhereInput = { ...roleFilter };

    if (params.date) {
      where.planDate = new Date(params.date);
    } else {
      const dateFilter: Prisma.DateTimeFilter = {};
      if (params.from) dateFilter.gte = new Date(params.from);
      if (params.to) dateFilter.lte = new Date(params.to);
      if (Object.keys(dateFilter).length) where.planDate = dateFilter;
    }

    if (params.employeeId) where.employeeId = params.employeeId;
    if (params.agencyId) where.agencyId = params.agencyId;
    if (params.status) where.status = params.status as any;
    if (params.province || params.agencyLevel || params.agencyType) {
      where.agency = {};
      if (params.province) where.agency = { ...where.agency, province: params.province } as any;
      if (params.agencyLevel) where.agency = { ...where.agency, level: params.agencyLevel } as any;
      if (params.agencyType) where.agency = { ...where.agency, type: params.agencyType } as any;
    }

    // Filter by closer's team: find all sales employees in the same team as the closer
    if (params.closerId) {
      const closer = await this.prisma.employee.findUnique({
        where: { id: params.closerId },
        select: { teamId: true },
      });
      if (closer?.teamId) {
        const teamMembers = await this.prisma.employee.findMany({
          where: { teamId: closer.teamId, position: 'sales' },
          select: { id: true },
        });
        const memberIds = teamMembers.map((m) => m.id);
        // Intersect with any existing employeeId filter
        if (params.employeeId) {
          where.employeeId = memberIds.includes(params.employeeId) ? params.employeeId : '__no_match__';
        } else {
          where.employeeId = { in: memberIds };
        }
      }
    }

    const plans = await this.prisma.visitPlan.findMany({
      where,
      orderBy: [{ planDate: 'desc' }, { createdAt: 'desc' }],
      include: {
        agency: { select: { id: true, code: true, name: true, zone: true, province: true, level: true, type: true } },
        employee: { select: { id: true, code: true, name: true, teamId: true } },
        checkin: {
          select: {
            id: true, checkinAt: true, checkOutAt: true, durationMinutes: true,
            withinRadius: true, distanceMeters: true, latitude: true, longitude: true,
            contactName: true, contactPosition: true, contactPhone: true,
            photos: { select: { id: true, url: true, phase: true, takenAt: true } },
          },
        },
        report: true,
        workPhotos: { select: { id: true, url: true, caption: true, takenAt: true } },
        tasks: { where: { status: { not: 'done' } }, select: { id: true, title: true, dueDate: true } },
        posmTransactions: {
          select: {
            id: true, quantity: true,
            posmItem: { select: { name: true, unit: true } },
          },
        },
      },
    });

    // Gather unique teamIds from plans to look up closers
    const teamIds = [...new Set(plans.map((p) => (p.employee as any).teamId).filter(Boolean))];
    let closersByTeam: Map<string, { id: string; name: string; code: string }> = new Map();
    if (teamIds.length > 0) {
      const closers = await this.prisma.employee.findMany({
        where: { teamId: { in: teamIds }, position: 'closer' },
        select: { id: true, code: true, name: true, teamId: true },
      });
      for (const c of closers) {
        if (c.teamId) closersByTeam.set(c.teamId, { id: c.id, name: c.name, code: c.code });
      }
    }

    // บทสนทนาที่ sale บันทึกไว้ — อยู่คนละตาราง ต้อง join เอง ไม่งั้นรายงานไม่เห็นสิ่งที่ sale กรอก
    const planIds = plans.map((p) => p.id);
    const convs = planIds.length
      ? await this.prisma.conversationLog.findMany({
          where: { visitPlanId: { in: planIds } },
          orderBy: { createdAt: 'desc' },
        }).catch(() => [] as any[])
      : [];
    const authorIds = [...new Set(convs.map((c) => c.authorId).filter(Boolean))];
    const authors = authorIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } }).catch(() => [])
      : [];
    const authorName = new Map(authors.map((u) => [u.id, u.name]));
    const convsByPlan = new Map<string, any[]>();
    for (const c of convs) {
      if (!c.visitPlanId) continue;
      const list = convsByPlan.get(c.visitPlanId) ?? [];
      list.push({ ...c, authorName: authorName.get(c.authorId) ?? '' });
      convsByPlan.set(c.visitPlanId, list);
    }

    const planRows = plans.map((plan) => {
      const teamId = (plan.employee as any).teamId as string | null;
      const closer = teamId ? (closersByTeam.get(teamId) ?? null) : null;
      const posmItems = (plan.posmTransactions as any[]).map((tx) => ({
        name: tx.posmItem.name,
        quantity: tx.quantity,
        unit: tx.posmItem.unit,
      }));
      const { posmTransactions, ...rest } = plan as any;
      return { ...rest, sourceType: 'plan', closer, posmItems, conversationLogs: convsByPlan.get(plan.id) ?? [] };
    });

    const apptRows = await this.appointmentCheckinRows(params);
    return [...planRows, ...apptRows].sort(
      (a, b) => new Date(b.planDate).getTime() - new Date(a.planDate).getTime(),
    );
  }

  /**
   * การเข้าพบที่เช็คอินจากหน้า Appointments — คนละตารางกับ VisitCheckin
   * ระบบนั้นบันทึกแค่เวลา ไม่เก็บพิกัด distance/GPS จึงเป็น null (แสดงเป็น n/a)
   */
  private async appointmentCheckinRows(params: { from?: string; to?: string; date?: string; agencyId?: string }) {
    const where: Prisma.AppointmentWhereInput = { checkInAt: { not: null }, deletedAt: null };
    if (params.date) {
      where.apptDate = new Date(params.date);
    } else {
      const f: Prisma.DateTimeFilter = {};
      if (params.from) f.gte = new Date(params.from);
      if (params.to) f.lte = new Date(params.to);
      if (Object.keys(f).length) where.apptDate = f;
    }
    if (params.agencyId) where.agencyId = params.agencyId;

    const appts = await this.prisma.appointment.findMany({
      where,
      orderBy: { apptDate: 'desc' },
      take: 500,
      include: {
        agency: { select: { id: true, code: true, name: true, zone: true, province: true, level: true, type: true } },
        sale: { select: { id: true, name: true } },
      },
    }).catch(() => [] as any[]);

    return (appts as any[]).map((a) => {
      const mins = a.checkInAt && a.checkOutAt
        ? Math.max(0, Math.round((new Date(a.checkOutAt).getTime() - new Date(a.checkInAt).getTime()) / 60000))
        : null;
      return {
        id: `appt-${a.id}`,
        sourceType: 'appointment',
        planDate: a.apptDate,
        status: a.status === 'completed' ? 'done' : a.status,
        actionType: 'appointment',
        note: [a.customerName ? `Customer: ${a.customerName}` : null, a.purpose, a.notes].filter(Boolean).join(' · '),
        agency: a.agency,
        employee: { id: a.sale?.id ?? '', code: '', name: a.sale?.name ?? '' },
        closer: null,
        checkin: {
          id: `appt-ci-${a.id}`,
          checkinAt: a.checkInAt,
          checkOutAt: a.checkOutAt,
          durationMinutes: mins,
          // หน้า Appointments ไม่ได้ขอพิกัดตอนเช็คอิน — ไม่มีข้อมูลให้แสดงจริง ๆ
          latitude: null, longitude: null, distanceMeters: null, withinRadius: null,
          contactName: a.receptionName ?? null, contactPosition: null, contactPhone: a.contactPhone ?? null,
          photos: [],
        },
        report: null,
        workPhotos: [],
        tasks: [],
        posmItems: [],
        conversationLogs: [],
      };
    });
  }

  // ---- AI Insight ----
  async getAiInsight(user: RequestUser, planId: string) {
    const plan = await this.getPlan(user, planId);
    const agencyId = plan.agencyId;

    // ประวัติการเยี่ยมทั้งหมดของ Agency นี้
    const history = await this.prisma.visitPlan.findMany({
      where: { agencyId, status: 'done' },
      orderBy: { planDate: 'desc' },
      take: 20,
      include: { report: { select: { newLeads: true, interestLevel: true } } },
    });

    const daysSinceLast = history.length > 0
      ? Math.floor((Date.now() - new Date(history[0].planDate).getTime()) / 86400000)
      : 999;

    const totalLeads = history.reduce((s, h) => s + (h.report?.newLeads ?? 0), 0);

    // visits in last 3 months
    const threeMonthsAgo = new Date(); threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
    const recentVisits = history.filter((h) => new Date(h.planDate) >= threeMonthsAgo).length;

    // ความสนใจล่าสุด
    const latestInterest = history[0]?.report?.interestLevel ?? null;

    // Relationship score (0-100)
    const freqScore = Math.min(30, recentVisits * 5);
    const leadScore = Math.min(20, totalLeads * 2);
    const recencyScore = Math.max(0, 50 - Math.floor(daysSinceLast / 3));
    const relationshipScore = freqScore + leadScore + recencyScore;

    const riskLevel =
      relationshipScore >= 70 ? 'low'
      : relationshipScore >= 45 ? 'medium'
      : 'high';

    const suggestRevisitDays =
      daysSinceLast > 30 ? 7
      : daysSinceLast > 14 ? 14
      : 30;

    return {
      daysSinceLast,
      totalVisits: history.length,
      recentVisits,
      totalLeads,
      latestInterest,
      relationshipScore,
      riskLevel,
      suggestRevisitDays,
    };
  }

  private async buildRoleFilter(user: RequestUser): Promise<Prisma.VisitPlanWhereInput> {
    if (user.activeRole === 'sales') {
      const emp = await this.requireEmployee(user.id);
      return { employeeId: emp.id };
    }
    return {};
  }
}
