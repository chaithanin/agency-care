import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { giveToMain, mainSellerByAgency, mainSellerRows } from '../assignment/agency-sellers.rules';
import { applySellerChanges, readSellerRows } from '../assignment/agency-sellers';
import { AssignmentPlanStatus, VisitStatus, TaskType, TaskStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { ApprovePlanDto, GeneratePlanDto, SaveVersionDto, SubmitPlanDto } from './assignment-plan.dto';
import { FIELD_VISIT_POSITIONS } from '../common/positions';
import { AgencyOnboardingService } from '../agency-onboarding/agency-onboarding.service';

@Injectable()
export class AssignmentPlanService {
  constructor(
    private prisma: PrismaService,
    // Publishing a plan hands agencies to sellers in bulk. Optional so a bare unit test can build
    // the service without it.
    @Optional() private onboarding?: AgencyOnboardingService,
  ) {}

  // ─── แยกปี/เดือนจาก period แบบทนทาน (รองรับ suffix เช่น "2026-07A", "2026-07-1") ──
  private parsePeriod(period: string): { year: number; month: number } {
    // จับ YYYY-MM ที่ต้นสตริง เมิน suffix ที่ตามมา
    const match = (period ?? '').match(/^(\d{4})-(\d{1,2})/);
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      if (year >= 2000 && year <= 2100 && month >= 1 && month <= 12) {
        return { year, month };
      }
    }
    // fallback: เดือนปัจจุบัน (กัน publish ล้มเพราะ period format แปลก)
    const now = new Date();
    return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 };
  }

  // ─── คำนวณวันทำการ (จ-ศ) ของเดือนตาม period ──────────────────────────
  private computeWorkingDays(period: string): Date[] {
    const { year: y, month: m } = this.parsePeriod(period); // m = 1-indexed
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const workingDays: Date[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(Date.UTC(y, m - 1, d));
      const dow = dt.getUTCDay(); // 0=Sun, 6=Sat
      if (dow !== 0 && dow !== 6) workingDays.push(dt);
    }
    if (workingDays.length === 0) workingDays.push(new Date(Date.UTC(y, m - 1, 1)));
    return workingDays;
  }

  // ─── กระจายวันเยี่ยมของเซล 1 คน ──────────────────────────────────────────
  // เป้าหมาย: แต่ละวันที่มีงานมี agency ~minPerDay ตัว AND วันที่มีงานกระจายทั่วทั้งเดือน
  // (ไม่กระจุกต้นเดือน) เช่น 30 agency / 23 วันทำงาน → ใช้ 10 วันแบบเว้นระยะทั่วเดือน วันละ 3
  private planDatesForEmployee(count: number, workingDays: Date[], minPerDay = 3): Date[] {
    if (count <= 0) return [];
    const W = workingDays.length;
    // จำนวน "วันที่มีงาน" = floor(count/minPerDay) เพื่อให้แต่ละวันได้ ~minPerDay
    // อย่างน้อย 1 วัน และไม่เกินจำนวนวันทำการที่มี
    const activeDays = Math.min(Math.max(1, Math.floor(count / minPerDay)), W);
    const dates: Date[] = [];
    for (let i = 0; i < count; i++) {
      // แบ่ง agency เป็น activeDays กลุ่ม (~minPerDay ตัว/กลุ่ม)
      const group = Math.floor((i * activeDays) / count); // 0..activeDays-1
      // แผ่กลุ่มให้กระจายทั่วทุกวันทำงานของเดือน (เว้นระยะเท่าๆ กัน)
      const wd = Math.min(Math.floor((group * W) / activeDays), W - 1);
      dates.push(workingDays[wd]);
    }
    return dates;
  }

  // จำนวนครั้งเยี่ยม/เดือน ตามระดับ agency
  private static VISITS_PER_MONTH: Record<string, number> = {
    VIP: 8, A: 4, B: 2, C: 1, D: 1,
  };

  // ─── สร้าง VisitPlan แบบ tier-based + ข้ามวันหยุดของแต่ละ sale ─────────────
  private async buildTierVisitPlans(
    items: Array<{ agencyId: string; employeeId: string }>,
    period: string,
    workingDays: Date[],
    autoNote: string,
  ) {
    const dstr = (d: Date) => d.toISOString().slice(0, 10);
    const agencyIds = [...new Set(items.map((i) => i.agencyId))];
    const empIds = [...new Set(items.map((i) => i.employeeId))];
    const { year, month } = this.parsePeriod(period);
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month, 1)); // exclusive

    // ระดับ agency
    const ags = await this.prisma.agency.findMany({
      where: { id: { in: agencyIds } },
      select: { id: true, level: true },
    });
    const levelOf = new Map(ags.map((a) => [a.id, String(a.level)]));

    // วันหยุดบริษัท (มีผลทุกคน)
    const companyHols = await this.prisma.workCalendar.findMany({
      where: { isHoliday: true, date: { gte: monthStart, lt: monthEnd } },
      select: { date: true },
    });
    const companyHolSet = new Set(companyHols.map((h) => dstr(h.date)));
    const baseDays = workingDays.filter((d) => !companyHolSet.has(dstr(d)));

    // วันหยุดราย sale: EmployeeHoliday + ใบลาที่อนุมัติ
    const offByEmp = new Map<string, Set<string>>();
    const addOff = (emp: string, ds: string) => {
      const s = offByEmp.get(emp) ?? new Set<string>();
      s.add(ds);
      offByEmp.set(emp, s);
    };
    const empHols = await this.prisma.employeeHoliday.findMany({
      where: { employeeId: { in: empIds }, date: { gte: monthStart, lt: monthEnd } },
      select: { employeeId: true, date: true },
    });
    for (const h of empHols) addOff(h.employeeId, dstr(h.date));

    const leaves = await this.prisma.leaveRequest.findMany({
      where: {
        employeeId: { in: empIds },
        status: 'approved',
        startDate: { lt: monthEnd },
        endDate: { gte: monthStart },
      },
      select: { employeeId: true, startDate: true, endDate: true },
    });
    for (const lv of leaves) {
      let d = new Date(Math.max(new Date(lv.startDate).getTime(), monthStart.getTime()));
      const end = new Date(lv.endDate).getTime();
      while (d.getTime() < monthEnd.getTime() && d.getTime() <= end) {
        addOff(lv.employeeId, dstr(d));
        d = new Date(d.getTime() + 86_400_000);
      }
    }

    // จัดกลุ่ม item ตาม employee
    const itemsByEmp = new Map<string, typeof items>();
    for (const item of items) {
      const arr = itemsByEmp.get(item.employeeId) ?? [];
      arr.push(item);
      itemsByEmp.set(item.employeeId, arr);
    }

    const out: Array<{
      id: string; agencyId: string; employeeId: string;
      planDate: Date; status: VisitStatus; priority: string; note: string;
    }> = [];

    for (const [empId, empItems] of itemsByEmp) {
      const off = offByEmp.get(empId) ?? new Set<string>();
      let avail = baseDays.filter((d) => !off.has(dstr(d)));
      if (avail.length === 0) avail = baseDays.length ? baseDays : workingDays;

      // ขยายเป็นรายการเยี่ยมตาม tier แบบ round-robin (กระจายครั้งของแต่ละ agency)
      const agList = empItems.map((it) => ({
        agencyId: it.agencyId,
        v: AssignmentPlanService.VISITS_PER_MONTH[levelOf.get(it.agencyId) ?? 'C'] ?? 1,
      }));
      const maxV = Math.max(1, ...agList.map((a) => a.v));
      const seq: string[] = [];
      for (let r = 0; r < maxV; r++) {
        for (const a of agList) if (r < a.v) seq.push(a.agencyId);
      }

      const n = seq.length;
      for (let i = 0; i < n; i++) {
        const day = avail[Math.floor((i * avail.length) / n)] ?? avail[avail.length - 1];
        out.push({
          id: randomUUID(),
          agencyId: seq[i],
          employeeId: empId,
          planDate: day,
          status: VisitStatus.pending,
          priority: 'medium',
          note: autoNote,
        });
      }
    }
    return out;
  }

  // ─── สร้างแผนใหม่ (AI propose → draft) ─────────────────────────────────
  async generate(user: RequestUser, dto: GeneratePlanDto) {
    const { period, maxPerSales, title } = dto;

    // ตรวจว่าไม่มีแผน active/published สำหรับเดือนนี้อยู่แล้ว
    const existing = await this.prisma.assignmentPlan.findFirst({
      where: { period, status: { in: ['published', 'active'] } },
    });
    if (existing) {
      throw new BadRequestException(`A Published/Active ${period} plan already exists (ID: ${existing.id})`);
    }

    const cap = maxPerSales && maxPerSales > 0 ? maxPerSales : undefined;

    // โหลด agencies + sales employees + การดูแล agency ปัจจุบัน (AgencyAssignment)
    const [agencies, employees, assigns] = await Promise.all([
      this.prisma.agency.findMany({
        where: { status: 'active' },
        select: { id: true, code: true, name: true, zone: true },
        orderBy: { code: 'asc' },
      }),
      this.prisma.employee.findMany({
        // แจกร้านให้ทั้ง Sales และ Closer (เงื่อนไขเดียวกัน)
        where: { isActive: true, position: { in: [...FIELD_VISIT_POSITIONS] as never } },
        select: { id: true, name: true, code: true, zone: true },
        orderBy: { code: 'asc' },
      }),
      this.prisma.agencyAssignment.findMany({
        where: { isActive: true },
        select: { agencyId: true, employeeId: true, assignedAt: true, role: true, employee: { select: { position: true } } },
        orderBy: { assignedAt: 'desc' },
      }),
    ]);

    if (employees.length === 0) {
      throw new BadRequestException('No sales/closer in the system yet');
    }

    // เซลที่ดูแล agency อยู่แล้ว — ใช้จัดลำดับความสำคัญ. The agency's MAIN seller (owner, 2026-12-22:
    // a plan names one person per agency, and publishing it keeps the co-seller); it used to be
    // whoever was assigned last.
    const empIds = new Set(employees.map((e) => e.id));
    const ownerByAgency = new Map<string, string>();
    for (const [agencyId, employeeId] of mainSellerByAgency(assigns)) {
      if (empIds.has(employeeId)) ownerByAgency.set(agencyId, employeeId);
    }

    // ─── Algorithm: เซลที่ดูแลอยู่ได้ก่อน → แล้วค่อย zone-balanced ─────────────
    const load = new Map<string, number>(employees.map((e) => [e.id, 0]));
    const hasRoom = (e: { id: string }) => cap === undefined || (load.get(e.id) ?? 0) < cap;

    const proposalItems = agencies
      .map((a) => {
        // 1) เซลที่ดูแล agency นี้อยู่แล้ว — ให้ก่อนถ้ายังไม่เต็มโควต้า
        const ownerId = ownerByAgency.get(a.id);
        if (ownerId && hasRoom({ id: ownerId })) {
          load.set(ownerId, (load.get(ownerId) ?? 0) + 1);
          return { agencyId: a.id, employeeId: ownerId };
        }
        // 2) ไม่มีเซลดูแล (หรือเต็มโควต้า) → กระจายตามโซนแบบสมดุลภาระ
        const sameZone = a.zone ? employees.filter((e) => e.zone === a.zone && hasRoom(e)) : [];
        const pool = sameZone.length ? sameZone : employees.filter(hasRoom);
        if (!pool.length) return null; // เต็มโควต้า
        const chosen = pool.reduce((best, e) => ((load.get(e.id) ?? 0) < (load.get(best.id) ?? 0) ? e : best));
        load.set(chosen.id, (load.get(chosen.id) ?? 0) + 1);
        return { agencyId: a.id, employeeId: chosen.id };
      })
      .filter(Boolean) as { agencyId: string; employeeId: string }[];

    // ─── บันทึก plan + version 1 ──────────────────────────────────────────
    const planId = randomUUID();
    const versionId = randomUUID();

    await this.prisma.$transaction(async (tx) => {
      await tx.assignmentPlan.create({
        data: {
          id: planId,
          period,
          title: title ?? `Monthly plan ${period}`,
          status: 'draft',
          totalAgencies: proposalItems.length,
          totalSales: employees.length,
          createdById: user.id,
        },
      });

      await tx.planVersion.create({
        data: {
          id: versionId,
          planId,
          versionNo: 1,
          note: 'Plan generated automatically by AI',
          isCurrent: true,
          createdById: user.id,
          items: {
            createMany: {
              data: proposalItems.map((p) => ({
                id: randomUUID(),
                agencyId: p.agencyId,
                employeeId: p.employeeId,
              })),
            },
          },
        },
      });
    });

    return this.getById(user, planId);
  }

  // ─── สร้าง visit plan ของเดือนโดยตรงจาก AgencyAssignment ที่ active ──────────
  // (ไม่ผ่าน draft/version/publish — ใช้ ownership จริง เช่น ที่ import จากไฟล์)
  async generateFromAssignments(user: RequestUser, period: string, employeeIds?: string[]) {
    // Visits are planned for each agency's MAIN seller only (owner, 2026-12-22): a co-seller would
    // otherwise get the agency's whole tier schedule again. Every active row is read, so the main
    // seller is decided before the chosen people are picked out.
    const pick = employeeIds && employeeIds.length ? new Set(employeeIds) : null;
    const assignments = mainSellerRows(await this.prisma.agencyAssignment.findMany({
      where: { isActive: true },
      select: { agencyId: true, employeeId: true, role: true, assignedAt: true, employee: { select: { position: true } } },
    })).filter((a) => !pick || pick.has(a.employeeId));
    if (!assignments.length) throw new BadRequestException('No active agency assignment');

    const items = assignments.map((a) => ({ agencyId: a.agencyId, employeeId: a.employeeId }));
    const workingDays = this.computeWorkingDays(period);
    const autoNote = `[MonthlyFromAssignments:${period}]`;
    const visitPlanData = await this.buildTierVisitPlans(items, period, workingDays, autoNote);

    await this.prisma.$transaction(
      async (tx) => {
        // ลบ visit plan เก่าที่ auto-gen จาก assignment สำหรับเดือนนี้ (pending)
        await tx.visitPlan.deleteMany({ where: { note: { contains: autoNote }, status: 'pending' } });
        if (visitPlanData.length > 0) {
          // the person who asked for the month's plans entered them (2026-12-12)
          await tx.visitPlan.createMany({ data: visitPlanData.map((vp) => ({ ...vp, createdById: user.id })) });
          const taskData = visitPlanData.map((vp) => ({
            id: randomUUID(),
            title: 'Visit Scheduled',
            description: `Monthly plan ${period} (from agency list)`,
            dueDate: vp.planDate,
            priority: 'medium' as const,
            status: TaskStatus.pending,
            type: 'auto' as TaskType,
            assignedToId: vp.employeeId,
            agencyId: vp.agencyId,
            tag: 'visit',
            createdById: user.id,
          }));
          await tx.task.createMany({ data: taskData });
        }
      },
      { timeout: 60000 },
    );

    // สรุปจำนวนต่อพนักงาน
    const perEmp = new Map<string, number>();
    for (const vp of visitPlanData) perEmp.set(vp.employeeId, (perEmp.get(vp.employeeId) ?? 0) + 1);
    return { period, visitPlansCreated: visitPlanData.length, employees: perEmp.size };
  }

  // ─── List all plans ──────────────────────────────────────────────────────
  async list() {
    const plans = await this.prisma.assignmentPlan.findMany({
      orderBy: [{ period: 'desc' }, { createdAt: 'desc' }],
      include: {
        createdBy: { select: { id: true, name: true } },
        approvedBy: { select: { id: true, name: true } },
        versions: { select: { id: true, versionNo: true, note: true, isCurrent: true, createdAt: true } },
      },
    });
    return plans;
  }

  // ─── Get plan detail with current version items ───────────────────────────
  async getById(user: RequestUser, planId: string) {
    const plan = await this.prisma.assignmentPlan.findUnique({
      where: { id: planId },
      include: {
        createdBy: { select: { id: true, name: true } },
        approvedBy: { select: { id: true, name: true } },
        versions: {
          orderBy: { versionNo: 'desc' },
          include: {
            createdBy: { select: { id: true, name: true } },
            items: {
              include: {
                agency: { select: { id: true, code: true, name: true, zone: true } },
                employee: { select: { id: true, code: true, name: true, zone: true } },
              },
            },
          },
        },
      },
    });
    if (!plan) throw new NotFoundException('Plan not found');
    return plan;
  }

  // ─── แก้ไข items → สร้าง version ใหม่ ───────────────────────────────────
  async saveVersion(user: RequestUser, planId: string, dto: SaveVersionDto) {
    const plan = await this.prisma.assignmentPlan.findUnique({ where: { id: planId } });
    if (!plan) throw new NotFoundException('Plan not found');
    if (['published', 'active', 'closed'].includes(plan.status)) {
      throw new ForbiddenException('Published/Active/Closed plans cannot be edited');
    }

    // หา version ปัจจุบัน
    const currentVersion = await this.prisma.planVersion.findFirst({
      where: { planId, isCurrent: true },
      orderBy: { versionNo: 'desc' },
    });
    const nextVersionNo = currentVersion ? currentVersion.versionNo + 1 : 1;
    const newVersionId = randomUUID();

    await this.prisma.$transaction(async (tx) => {
      // ยกเลิก isCurrent ของ version เดิม
      if (currentVersion) {
        await tx.planVersion.update({
          where: { id: currentVersion.id },
          data: { isCurrent: false },
        });
      }
      // สร้าง version ใหม่
      await tx.planVersion.create({
        data: {
          id: newVersionId,
          planId,
          versionNo: nextVersionNo,
          note: dto.note ?? `Edited by ${user.name}`,
          isCurrent: true,
          createdById: user.id,
          items: {
            createMany: {
              data: dto.items.map((item) => ({
                id: randomUUID(),
                agencyId: item.agencyId,
                employeeId: item.employeeId,
                isLocked: item.isLocked ?? false,
                note: item.note,
              })),
            },
          },
        },
      });

      // update totalAgencies
      await tx.assignmentPlan.update({
        where: { id: planId },
        data: { totalAgencies: dto.items.length },
      });
    });

    return this.getById(user, planId);
  }

  // ─── ส่งอนุมัติ: draft → pending_approval ─────────────────────────────
  async submit(user: RequestUser, planId: string, dto: SubmitPlanDto) {
    const plan = await this.prisma.assignmentPlan.findUnique({ where: { id: planId } });
    if (!plan) throw new NotFoundException('Plan not found');
    if (plan.status !== 'draft') {
      throw new BadRequestException('Only Draft plans can be submitted for approval');
    }
    return this.prisma.assignmentPlan.update({
      where: { id: planId },
      data: { status: 'pending_approval' },
    });
  }

  // ─── อนุมัติ: pending_approval → approved (admin/super_admin only) ────
  async approve(user: RequestUser, planId: string, dto: ApprovePlanDto) {
    if (!['admin', 'super_admin'].includes(user.role)) {
      throw new ForbiddenException('Admin only');
    }
    const plan = await this.prisma.assignmentPlan.findUnique({ where: { id: planId } });
    if (!plan) throw new NotFoundException('Plan not found');
    if (plan.status !== 'pending_approval') {
      throw new BadRequestException('Only plans pending approval');
    }
    return this.prisma.assignmentPlan.update({
      where: { id: planId },
      data: {
        status: 'approved',
        approvedById: user.id,
        approvedAt: new Date(),
      },
    });
  }

  // ─── Publish → apply AgencyAssignment ────────────────────────────────────
  async publish(user: RequestUser, planId: string) {
    if (!['admin', 'super_admin'].includes(user.role)) {
      throw new ForbiddenException('Admin only');
    }
    const plan = await this.prisma.assignmentPlan.findUnique({
      where: { id: planId },
      include: {
        versions: {
          where: { isCurrent: true },
          include: { items: true },
          take: 1,
        },
      },
    });
    if (!plan) throw new NotFoundException('Plan not found');
    if (plan.status !== 'approved') {
      throw new BadRequestException('Must be approved before publishing');
    }

    const currentVersion = plan.versions[0];
    if (!currentVersion || !currentVersion.items.length) {
      throw new BadRequestException('No assignment items yet');
    }

    const items = currentVersion.items;
    const agencyIds = [...new Set(items.map((i) => i.agencyId))];

    // ─── คำนวณวันทำการในเดือนนั้น ──────────────────────────────────────────
    const workingDays = this.computeWorkingDays(plan.period);
    const autoNote = `[AssignmentPlan:${planId}]`;

    // สร้าง VisitPlan แบบ tier-based (VIP8/A4/B2/C1/D1) กระจายทั่ววันทำงาน
    // ข้ามวันหยุดบริษัท (WorkCalendar) + วันหยุดราย sale (EmployeeHoliday + ลาที่อนุมัติ)
    const visitPlanData = await this.buildTierVisitPlans(items, plan.period, workingDays, autoNote);

    await this.prisma.$transaction(async (tx) => {
      // The plan's person becomes each agency's MAIN seller (owner, 2026-12-22). The main seller before
      // them is taken off; the co-seller and any support manager stay. This used to end EVERY row of
      // these agencies and create the plan's pairs, so publishing dropped the second person.
      const before = await readSellerRows(tx, agencyIds);
      await applySellerChanges(tx, items.map((i) => {
        const rows = before.filter((r) => r.agencyId === i.agencyId);
        return { agencyId: i.agencyId, change: giveToMain(rows, i.employeeId), before: rows };
      }));

      // ลบ VisitPlan เก่าที่ auto-gen จากแผนนี้ (กรณี re-publish)
      await tx.visitPlan.deleteMany({
        where: { note: { contains: autoNote }, status: 'pending' },
      });
      // สร้าง VisitPlan ใหม่จากแผน
      if (visitPlanData.length > 0) {
        // the publisher entered them (2026-12-12)
        await tx.visitPlan.createMany({ data: visitPlanData.map((vp) => ({ ...vp, createdById: user.id })) });
      }

      // สร้าง Task records สำหรับแต่ละ sales (งานที่ sales จะเห็น)
      if (visitPlanData.length > 0) {
        const taskData = visitPlanData.map((vp) => ({
          id: randomUUID(),
          title: `Visit Scheduled`,
          description: `Assigned from assignment plan ${plan.period}`,
          dueDate: vp.planDate,
          priority: 'medium' as const,
          status: TaskStatus.pending,
          type: 'auto' as TaskType,
          assignedToId: vp.employeeId,
          agencyId: vp.agencyId,
          tag: 'visit',
          createdById: user.id,
        }));
        await tx.task.createMany({ data: taskData });
      }

      // update plan status
      await tx.assignmentPlan.update({
        where: { id: planId },
        data: { status: 'published', publishedAt: new Date() },
      });
    });

    // After the transaction, not inside it: the onboarding is a consequence of the assignments
    // having been written, and must not be able to roll them back.
    await this.onboarding?.onSellersAssigned(agencyIds, user.id);
    return { published: true, applied: items.length, visitPlansCreated: visitPlanData.length };
  }

  // ─── สร้าง Task สำหรับแผนที่ published แล้ว (sync/สร้างงานใหม่) ──────────
  async createTasksForPlan(user: RequestUser, planId: string) {
    if (!['admin', 'super_admin'].includes(user.role)) {
      throw new ForbiddenException('Admin only');
    }
    const plan = await this.prisma.assignmentPlan.findUnique({
      where: { id: planId },
    });
    if (!plan) throw new NotFoundException('Plan not found');
    if (!['published', 'active'].includes(plan.status)) {
      throw new BadRequestException('Only Published plans');
    }

    // ดึง AgencyAssignment ที่เกี่ยวข้องกับแผนนี้ (จำนวน agency ที่ assign)
    // Each agency's MAIN seller only (owner, 2026-12-22): a co-seller gets no second set of visit tasks.
    const assignments = mainSellerRows(await this.prisma.agencyAssignment.findMany({
      where: { isActive: true },
      include: { employee: true, agency: true },
    }));

    if (!assignments.length) {
      throw new BadRequestException('No agency assignment found for this plan');
    }

    // คำนวณวันทำการเพื่อกระจาย task ให้ employee
    const workingDays = this.computeWorkingDays(plan.period);

    // สร้าง visit list จาก assignment: อย่างน้อย 3 agency ต่อวันทำงาน
    const assignByEmp = new Map<string, typeof assignments>();
    for (const assign of assignments) {
      const arr = assignByEmp.get(assign.employeeId) ?? [];
      arr.push(assign);
      assignByEmp.set(assign.employeeId, arr);
    }
    const visitList = [] as Array<(typeof assignments)[number] & { planDate: Date }>;
    for (const [, empAssigns] of assignByEmp) {
      const dates = this.planDatesForEmployee(empAssigns.length, workingDays, 3);
      empAssigns.forEach((assign, i) => {
        visitList.push({ ...assign, planDate: dates[i] });
      });
    }

    // ตรวจสอบว่า task มีอยู่แล้วหรือไม่
    const existingTaskCount = await this.prisma.task.count({
      where: {
        tag: 'visit',
        description: { contains: plan.period },
        status: TaskStatus.pending,
      },
    });

    // สร้าง Task จาก visit list
    const taskData = visitList.map((visit) => ({
      id: randomUUID(),
      title: `Visit Scheduled`,
      description: `Assigned from assignment plan ${plan.period}`,
      dueDate: visit.planDate,
      priority: 'medium' as const,
      status: TaskStatus.pending,
      type: 'auto' as TaskType,
      assignedToId: visit.employeeId,
      agencyId: visit.agencyId,
      tag: 'visit',
      createdById: user.id,
    }));

    await this.prisma.task.createMany({
      data: taskData,
      skipDuplicates: true,
    });

    return {
      synced: true,
      tasksCreated: taskData.length,
      existingTaskCount,
    };
  }

  // ─── ลบ Task ที่สร้างจากแผน ──────
  async deleteTasksForPlan(user: RequestUser, planId: string) {
    if (!['admin', 'super_admin'].includes(user.role)) {
      throw new ForbiddenException('Admin only');
    }
    const plan = await this.prisma.assignmentPlan.findUnique({
      where: { id: planId },
    });
    if (!plan) throw new NotFoundException('Plan not found');

    // ลบ Task ที่สร้างจากแผนนี้ (โดยใช้ description เป็น identifier)
    const result = await this.prisma.task.deleteMany({
      where: {
        tag: 'visit',
        description: { contains: plan.period },
        type: 'auto',
      },
    });

    return {
      deleted: true,
      tasksDeleted: result.count,
      message: `Deleted ${result.count} tasks created from plan ${plan.period}`,
    };
  }

  // ─── Rollback ไป version เก่า (สร้าง version ใหม่จาก version นั้น) ──────
  async rollback(user: RequestUser, planId: string, targetVersionId: string) {
    const plan = await this.prisma.assignmentPlan.findUnique({ where: { id: planId } });
    if (!plan) throw new NotFoundException('Plan not found');
    if (['published', 'active', 'closed'].includes(plan.status)) {
      throw new ForbiddenException('Cannot roll back a Published plan');
    }

    const targetVersion = await this.prisma.planVersion.findFirst({
      where: { id: targetVersionId, planId },
      include: { items: true },
    });
    if (!targetVersion) throw new NotFoundException('Version not found');

    const currentVersion = await this.prisma.planVersion.findFirst({
      where: { planId, isCurrent: true },
    });
    const nextVersionNo = (currentVersion?.versionNo ?? 0) + 1;
    const newVersionId = randomUUID();

    await this.prisma.$transaction(async (tx) => {
      if (currentVersion) {
        await tx.planVersion.update({ where: { id: currentVersion.id }, data: { isCurrent: false } });
      }
      await tx.planVersion.create({
        data: {
          id: newVersionId,
          planId,
          versionNo: nextVersionNo,
          note: `Rolled back from v${targetVersion.versionNo}`,
          isCurrent: true,
          createdById: user.id,
          items: {
            createMany: {
              data: targetVersion.items.map((i) => ({
                id: randomUUID(),
                agencyId: i.agencyId,
                employeeId: i.employeeId,
                isLocked: i.isLocked,
                note: i.note,
              })),
            },
          },
        },
      });
      await tx.assignmentPlan.update({
        where: { id: planId },
        data: { status: 'draft' },
      });
    });

    return this.getById(user, planId);
  }

  // ─── ลบแผน ────────────────────────────────────────────────────────────────
  async delete(user: RequestUser, planId: string) {
    if (!['admin', 'super_admin'].includes(user.role)) {
      throw new ForbiddenException('Admin only');
    }
    const plan = await this.prisma.assignmentPlan.findUnique({ where: { id: planId } });
    if (!plan) throw new NotFoundException('Plan not found');

    // Admin ลบแผนสถานะใดก็ได้ — ล้าง visit plans/tasks ที่แผนสร้าง (เฉพาะ pending
    // เพื่อรักษาประวัติการเยี่ยมที่ทำจริงไปแล้ว) แล้วลบ versions/items/plan
    const autoNote = `[AssignmentPlan:${planId}]`;
    let visitPlansDeleted = 0;
    let tasksDeleted = 0;
    let assignmentsReleased = 0;
    await this.prisma.$transaction(async (tx) => {
      // ลบ VisitPlan ที่ auto-gen จากแผนนี้ (เฉพาะที่ยังไม่ได้เยี่ยม)
      const vpRes = await tx.visitPlan.deleteMany({
        where: { note: { contains: autoNote }, status: 'pending' },
      });
      visitPlansDeleted = vpRes.count;
      // ลบ Task ที่สร้างจากแผนนี้ (match ตาม period ใน description — period แต่ละแผนไม่ซ้ำกัน)
      const taskRes = await tx.task.deleteMany({
        where: {
          tag: 'visit',
          description: `Assigned from assignment plan ${plan.period}`,
          status: TaskStatus.pending,
        },
      });
      tasksDeleted = taskRes.count;
      // คืน agency กลับ pool: ปลด AgencyAssignment ที่แผนนี้ assign (ตาม items) ออกจากเซล/closer
      const versions = await tx.planVersion.findMany({ where: { planId }, select: { id: true } });
      const versionIds = versions.map((v) => v.id);
      const items = await tx.planVersionItem.findMany({
        where: { versionId: { in: versionIds } },
        select: { agencyId: true, employeeId: true },
      });
      for (const it of items) {
        await tx.agencyAssignment.updateMany({
          where: { agencyId: it.agencyId, employeeId: it.employeeId, isActive: true },
          data: { isActive: false },
        }).catch(() => {});
      }
      assignmentsReleased = items.length;
      // ลบ items ในทุก version
      for (const vid of versionIds) {
        await tx.planVersionItem.deleteMany({ where: { versionId: vid } });
      }
      // ลบ versions
      await tx.planVersion.deleteMany({ where: { planId } });
      // ลบ plan
      await tx.assignmentPlan.delete({ where: { id: planId } });
    });

    return {
      message: 'Plan deleted',
      id: planId,
      period: plan.period,
      visitPlansDeleted,
      tasksDeleted,
      assignmentsReleased,
    };
  }
}
