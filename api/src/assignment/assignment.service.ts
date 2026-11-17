import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { isAssignerPosition } from '../common/positions';
import { AgencyAssignmentEngine } from './agency-assignment.engine';
import { AutoRescheduleService } from './auto-reschedule.service';
import { AgencyOnboardingService } from '../agency-onboarding/agency-onboarding.service';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class AssignmentService {
  constructor(
    private prisma: PrismaService,
    private agencyEngine: AgencyAssignmentEngine,
    private autoReschedule: AutoRescheduleService,
    private onboarding: AgencyOnboardingService,
    private audit: AuditService,
  ) {}

  private readonly logger = new Logger(AssignmentService.name);

  /**
   * Who may give an agency to somebody else (owner, 2026-10-27).
   *
   * Roles `admin` and `closer` always could — that is unchanged and is spelled out here rather than
   * left to the controller's `@Roles`, because the three write routes now admit `sales`/`staff` at
   * the guard so an Online Sale can reach them at all. Admitting them at the guard is only safe
   * because this runs first: a plain salesperson gets 403 from here, not from the decorator.
   *
   * That is the whole trade. The decorator cannot see `position` — it is a column on Employee, not
   * a claim on the token — which is the same reason `agency_support_manager` is checked in code
   * everywhere it appears.
   */
  async assertCanAssign(user: { id: string; role?: string | null }) {
    if (['admin', 'closer', 'manager', 'super_admin'].includes(user.role ?? '')) return;
    const emp = await this.prisma.employee
      .findFirst({ where: { userId: user.id }, select: { position: true } })
      .catch(() => null);
    if (isAssignerPosition(emp?.position)) return;
    throw new ForbiddenException('Only Online Sale, Closer or an administrator can assign an agency to a salesperson');
  }

  // Capacity Matrix — เซลแต่ละคนรับได้เท่าไร (capacity) / รับไปแล้วกี่ราย (assigned) / เหลือ (remaining)
  async capacityMatrix() {
    const emps = await this.prisma.employee.findMany({
      where: { isActive: true },
      select: { id: true, name: true, code: true, position: true, capacity: true, inTraining: true },
      orderBy: { name: 'asc' },
    });
    const counts = await this.prisma.agencyAssignment.groupBy({
      by: ['employeeId'],
      where: { isActive: true },
      _count: { _all: true },
    });
    const byEmp = new Map(counts.map((c) => [c.employeeId, c._count._all]));
    return emps.map((e) => {
      const assigned = byEmp.get(e.id) ?? 0;
      const capacity = e.capacity ?? 100;
      const remaining = capacity - assigned;
      const pct = capacity > 0 ? Math.round((assigned / capacity) * 100) : 0;
      return {
        employeeId: e.id, name: e.name, code: e.code, position: e.position,
        inTraining: e.inTraining, capacity, assigned, remaining, pct,
        status: remaining < 0 ? 'over' : pct >= 90 ? 'full' : pct >= 70 ? 'high' : 'ok',
      };
    });
  }

  async setCapacity(employeeId: string, capacity: number) {
    if (capacity == null || capacity < 0) throw new NotFoundException('Invalid capacity');
    return this.prisma.employee.update({ where: { id: employeeId }, data: { capacity } });
  }

  // มอบหมาย agency ให้ employee (upsert: ถ้าเคยมีแล้ว set active)
  // bulk assign agency→seller (จาก Excel import) + ตั้ง owner ให้ CustomerLead ที่ผูก agency นั้น
  async bulkAssign(items: { agencyId: string; employeeId: string }[], userId?: string) {
    let assigned = 0, ownersSet = 0;
    const assignedIds: string[] = [];
    for (const it of items) {
      if (!it.agencyId || !it.employeeId) continue;
      try {
        await this.prisma.agencyAssignment.upsert({
          where: { agencyId_employeeId: { agencyId: it.agencyId, employeeId: it.employeeId } },
          create: { agencyId: it.agencyId, employeeId: it.employeeId, isActive: true },
          update: { isActive: true, assignedAt: new Date() },
        });
        // ร้านที่ map ให้เซล = ร้าน priority → ตั้ง focus (จัดตารางงานก่อน)
        await this.prisma.agency.update({ where: { id: it.agencyId }, data: { isFocus: true } }).catch(() => {});
        assigned++;
        assignedIds.push(it.agencyId);
        const r = await this.prisma.customerLead.updateMany({
          where: { agencyId: it.agencyId },
          data: { ownerIds: [it.employeeId] },
        });
        ownersSet += r.count;
      } catch { /* skip failed */ }
    }
    // This is the spreadsheet path - the one the owner's "new agencies come to Onboarding with
    // their seller" is about. `assign` below has always told the onboarding; this did not, so an
    // uploaded agency kept an onboarding with nobody on it and no tasks.
    await this.onboarding.onSellersAssigned(assignedIds, userId);
    return { assigned, ownersSet };
  }

  async assign(agencyId: string, employeeId: string, userId?: string) {
    const [agency, employee] = await Promise.all([
      this.prisma.agency.findUnique({ where: { id: agencyId } }),
      this.prisma.employee.findUnique({ where: { id: employeeId } }),
    ]);
    if (!agency) throw new NotFoundException('Agency not found');
    if (!employee) throw new NotFoundException('Employee not found');

    const res = await this.prisma.agencyAssignment.upsert({
      where: { agencyId_employeeId: { agencyId, employeeId } },
      create: { agencyId, employeeId, isActive: true },
      update: { isActive: true, assignedAt: new Date() },
    });

    // ประวัติการมอบหมาย — AgencyAssignment เก็บแค่สถานะปัจจุบัน จึงต้อง log แยกไว้ที่ audit
    // ไม่งั้นย้าย seller แล้วรู้ไม่ได้เลยว่าใครเคยดูแลร้านนี้มาก่อน
    void this.audit.log(userId ?? employeeId, 'assign', 'agency', agencyId, {
      agencyName: agency.name, employeeId, employeeName: employee.name,
    });

    // A seller was given an agency: an onboarding with nobody on it gets this seller, and a new
    // agency without one gets its onboarding.
    //
    // This line used to call the OLD OnboardingService, which writes `agency_onboardings` - a
    // table no screen reads - behind a `.catch(() => {})`, and only for stages the column does not
    // default to. So it ran rarely, wrote somewhere invisible, and could not be seen failing.
    // Which agencies count as new is now decided in one place, inside `onSellerAssigned`.
    await this.onboarding.onSellerAssigned(agencyId, userId).catch((e) =>
      this.logger.warn(`onboarding onSellerAssigned(${agencyId}) failed: ${(e as Error).message}`),
    );
    return res;
  }

  async unassign(agencyId: string, employeeId: string, userId?: string) {
    await this.prisma.agencyAssignment.updateMany({
      where: { agencyId, employeeId },
      data: { isActive: false },
    });
    const [agency, employee] = await Promise.all([
      this.prisma.agency.findUnique({ where: { id: agencyId }, select: { name: true } }),
      this.prisma.employee.findUnique({ where: { id: employeeId }, select: { name: true } }),
    ]);
    void this.audit.log(userId ?? employeeId, 'unassign', 'agency', agencyId, {
      agencyName: agency?.name, employeeId, employeeName: employee?.name,
    });
    return { ok: true };
  }

  /** ประวัติการมอบหมายของ agency นี้ — ใครเคยดูแล มอบเมื่อไร ถอนเมื่อไร */
  async history(agencyId: string) {
    const logs = await this.prisma.auditLog.findMany({
      where: { entity: 'agency', entityId: agencyId, action: { in: ['assign', 'unassign'] } },
      orderBy: { createdAt: 'desc' }, take: 200,
      include: { user: { select: { name: true } } },
    }).catch(() => [] as any[]);
    return logs.map((l: any) => ({
      id: l.id,
      action: l.action,
      at: l.createdAt,
      by: l.user?.name ?? '',
      employeeName: (l.metadata as any)?.employeeName ?? '',
    }));
  }

  // agency ที่เซลส์คนนี้ดูแล
  byEmployee(employeeId: string) {
    return this.prisma.agencyAssignment.findMany({
      where: { employeeId, isActive: true },
      include: { agency: true },
      orderBy: { assignedAt: 'desc' },
    });
  }

  // Agency Assignment Engine Methods
  async getAgenciesByScore(employeeId: string, date: string, zone?: string) {
    return this.agencyEngine.scoreAgencies(employeeId, date, zone);
  }

  async getOptimalAssignments(employeeId: string, date: string, count: number = 3) {
    return this.agencyEngine.getOptimalAssignments(employeeId, date, count);
  }

  async getBackupAgencies(employeeId: string, date: string, zone?: string, excludeIds: string[] = []) {
    return this.agencyEngine.getBackupAgencies(employeeId, date, zone, excludeIds);
  }

  async checkConsecutiveAssignments(employeeId: string, agencyId: string, date: string) {
    return this.agencyEngine.checkConsecutiveAssignments(employeeId, agencyId, date);
  }

  // Auto-Reschedule Methods
  async handleCancellation(planId: string) {
    return this.autoReschedule.handleAgencyCancellation(planId);
  }

  async handleReschedule(planId: string, newDate: string) {
    return this.autoReschedule.handleAgencyReschedule(planId, newDate);
  }

  async handleSickLeave(employeeId: string, date: string) {
    return this.autoReschedule.handleEmployeeSickLeave(employeeId, date);
  }

  async getPendingReschedules() {
    return this.autoReschedule.getPendingReschedules();
  }

  async getRescheduleStats(month: string) {
    return this.autoReschedule.getRescheduleStats(month);
  }
}
