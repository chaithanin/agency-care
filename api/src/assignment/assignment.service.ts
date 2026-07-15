import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AgencyAssignmentEngine } from './agency-assignment.engine';
import { AutoRescheduleService } from './auto-reschedule.service';
import { OnboardingService } from '../onboarding/onboarding.service';

@Injectable()
export class AssignmentService {
  constructor(
    private prisma: PrismaService,
    private agencyEngine: AgencyAssignmentEngine,
    private autoReschedule: AutoRescheduleService,
    private onboarding: OnboardingService,
  ) {}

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
    if (capacity == null || capacity < 0) throw new NotFoundException('capacity ไม่ถูกต้อง');
    return this.prisma.employee.update({ where: { id: employeeId }, data: { capacity } });
  }

  // มอบหมาย agency ให้ employee (upsert: ถ้าเคยมีแล้ว set active)
  // bulk assign agency→seller (จาก Excel import) + ตั้ง owner ให้ CustomerLead ที่ผูก agency นั้น
  async bulkAssign(items: { agencyId: string; employeeId: string }[]) {
    let assigned = 0, ownersSet = 0;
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
        const r = await this.prisma.customerLead.updateMany({
          where: { agencyId: it.agencyId },
          data: { ownerIds: [it.employeeId] },
        });
        ownersSet += r.count;
      } catch { /* skip failed */ }
    }
    return { assigned, ownersSet };
  }

  async assign(agencyId: string, employeeId: string) {
    const [agency, employee] = await Promise.all([
      this.prisma.agency.findUnique({ where: { id: agencyId } }),
      this.prisma.employee.findUnique({ where: { id: employeeId } }),
    ]);
    if (!agency) throw new NotFoundException('ไม่พบ Agency');
    if (!employee) throw new NotFoundException('ไม่พบพนักงาน');

    const res = await this.prisma.agencyAssignment.upsert({
      where: { agencyId_employeeId: { agencyId, employeeId } },
      create: { agencyId, employeeId, isActive: true },
      update: { isActive: true, assignedAt: new Date() },
    });

    // agency ใหม่ (ยังไม่ active) → สร้าง Onboarding Task อัตโนมัติ (ตาม GTG workflow)
    if (['new', 'prospect', 'onboarding'].includes(agency.pipelineStage)) {
      await this.onboarding.start(agencyId, employeeId).catch(() => {});
    }
    return res;
  }

  async unassign(agencyId: string, employeeId: string) {
    await this.prisma.agencyAssignment.updateMany({
      where: { agencyId, employeeId },
      data: { isActive: false },
    });
    return { ok: true };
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
