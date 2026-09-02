import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { CreateEmployeeDto, UpdateEmployeeDto } from './dto/employee.dto';

@Injectable()
export class EmployeeService {
  constructor(private prisma: PrismaService) {}

  list() {
    return this.prisma.employee.findMany({
      orderBy: { code: 'asc' },
      include: {
        user: { select: { email: true, role: true, isActive: true, photoUrl: true } },
        team: { select: { id: true, name: true } },
        // นับเฉพาะร้านที่ยัง active (ที่ดูแลอยู่จริง) — ให้ตรงกับปุ่ม reset/disable
        _count: { select: { assignments: { where: { isActive: true } } } },
      },
    });
  }

  /**
   * Minimal roster for name resolution + assignment pickers — id/name/code only.
   * Safe for any authenticated user (no email/role/status), unlike the full list().
   */
  options() {
    return this.prisma.employee.findMany({
      where: { isActive: true }, // exclude resigned/disabled staff (matches the Disable button)
      orderBy: { code: 'asc' },
      select: { id: true, name: true, code: true },
    });
  }

  async get(id: string) {
    const emp = await this.prisma.employee.findUnique({
      where: { id },
      include: { user: { select: { email: true, role: true, photoUrl: true } } },
    });
    if (!emp) throw new NotFoundException('Employee not found');
    return emp;
  }

  /**
   * งานของ seller คนนี้ — เขาทำอะไรไปแล้ว และมีแผนอะไรต่อ
   * รวมจากหลายตารางเพราะงานของ seller กระจายอยู่คนละที่ (แผนเยี่ยม / task / เข้าออฟฟิศ)
   */
  async activity(id: string, q: { from?: string; to?: string } = {}) {
    const emp = await this.prisma.employee.findUnique({
      where: { id },
      select: { id: true, name: true, code: true, position: true, teamId: true, userId: true, user: { select: { photoUrl: true, email: true } } },
    });
    if (!emp) throw new NotFoundException('Employee not found');

    const from = q.from ? new Date(`${q.from}T00:00:00.000Z`) : new Date(Date.now() - 30 * 86400000);
    const to = q.to ? new Date(`${q.to}T23:59:59.999Z`) : new Date(Date.now() + 30 * 86400000);

    const [plans, tasks, officeVisits, agencies] = await Promise.all([
      this.prisma.visitPlan.findMany({
        where: { employeeId: id, planDate: { gte: from, lte: to } },
        select: {
          id: true, planDate: true, status: true, actionType: true, note: true,
          agency: { select: { id: true, name: true } },
          checkin: { select: { checkinAt: true, distanceMeters: true, withinRadius: true } },
        },
        orderBy: { planDate: 'desc' }, take: 300,
      }).catch(() => [] as any[]),
      this.prisma.task.findMany({
        where: {
          OR: [{ assignedToId: id }, { assigneeIds: { has: id } }], // งานที่แชร์ก็เป็นงานของเขา
          dueDate: { gte: from, lte: to },
        },
        select: { id: true, title: true, status: true, priority: true, dueDate: true, tag: true, agency: { select: { id: true, name: true } } },
        orderBy: { dueDate: 'desc' }, take: 300,
      }).catch(() => [] as any[]),
      this.prisma.officeVisit.findMany({
        where: { deletedAt: null, saleId: emp.userId ?? '__none__', visitAt: { gte: from, lte: to } },
        select: { id: true, visitAt: true, purpose: true, customerName: true, agencyId: true, note: true },
        orderBy: { visitAt: 'desc' }, take: 100,
      }).catch(() => [] as any[]),
      this.prisma.agencyAssignment.findMany({
        where: { employeeId: id, isActive: true },
        select: { agency: { select: { id: true, name: true, code: true } } },
      }).catch(() => [] as any[]),
    ]);

    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
    const isDay = (d: Date | string, day: string) => new Date(d).toISOString().slice(0, 10) === day;
    const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });

    return {
      employee: emp,
      agencies: agencies.map((a: any) => a.agency).filter(Boolean),
      summary: {
        plansTotal: plans.length,
        plansDone: plans.filter((p: any) => p.status === 'done').length,
        checkins: plans.filter((p: any) => p.checkin).length,
        tasksTotal: tasks.length,
        tasksDone: tasks.filter((t: any) => t.status === 'done').length,
        tasksOverdue: tasks.filter((t: any) => ['pending', 'in_progress', 'overdue'].includes(t.status) && t.dueDate && new Date(t.dueDate) < new Date(`${today}T00:00:00.000Z`)).length,
        officeVisits: officeVisits.length,
        // "วันนี้ทำอะไร / เมื่อวานทำอะไร / แผนต่อไป" ตามที่สเปกขอ
        today: plans.filter((p: any) => isDay(p.planDate, today)).length,
        yesterday: plans.filter((p: any) => isDay(p.planDate, yesterday)).length,
        upcoming: plans.filter((p: any) => p.planDate.toISOString().slice(0, 10) > today && p.status !== 'done').length,
      },
      plans, tasks, officeVisits,
    };
  }

  async create(dto: CreateEmployeeDto) {
    const dup = await this.prisma.employee.findUnique({ where: { code: dto.code } });
    if (dup) throw new BadRequestException(`Employee code ${dto.code} is already in use`);

    let userId: string | undefined;

    if (dto.userId) {
      // เชื่อมกับ User ที่มีอยู่แล้ว
      const user = await this.prisma.user.findUnique({ where: { id: dto.userId } });
      if (!user) throw new BadRequestException('Specified user not found');
      const already = await this.prisma.employee.findUnique({ where: { userId: dto.userId } });
      if (already) throw new BadRequestException(`This user is already linked to employee ${already.code}`);
      userId = dto.userId;
    } else if (dto.email && dto.password) {
      // สร้างบัญชี login ใหม่
      const dupUser = await this.prisma.user.findUnique({ where: { email: dto.email } });
      if (dupUser) throw new BadRequestException(`Email ${dto.email} is already in use`);
      const passwordHash = await argon2.hash(dto.password);
      const user = await this.prisma.user.create({
        data: { email: dto.email, passwordHash, name: dto.name, role: 'sales' },
      });
      userId = user.id;
    } else if (dto.email || dto.password) {
      throw new BadRequestException('Both email and password are required to create a login account');
    }

    return this.prisma.employee.create({
      data: {
        code: dto.code,
        name: dto.name,
        phone: dto.phone,
        zone: dto.zone,
        lineUserId: dto.lineUserId,
        ...(dto.position ? { position: dto.position } : {}),
        userId,
      },
    });
  }

  async update(id: string, dto: UpdateEmployeeDto) {
    const emp = await this.get(id);
    const { email, userId: linkUserId, ...rest } = dto;

    // แก้ CODE — กันซ้ำกับพนักงานคนอื่น (code เป็น unique)
    if (rest.code !== undefined) {
      const code = rest.code.trim();
      if (!code) throw new BadRequestException('Employee code cannot be empty');
      const dup = await this.prisma.employee.findFirst({ where: { code, NOT: { id } } });
      if (dup) throw new BadRequestException(`Employee code ${code} is already in use`);
      rest.code = code;
    }

    if (email) {
      if (!emp.userId) throw new BadRequestException('This employee has no login account yet');
      const dup = await this.prisma.user.findFirst({ where: { email, NOT: { id: emp.userId } } });
      if (dup) throw new BadRequestException(`Email ${email} is already in use`);
      await this.prisma.user.update({ where: { id: emp.userId }, data: { email } });
    }

    // เชื่อม / ยกเลิกเชื่อม User ที่มีอยู่
    let resolvedUserId: string | null | undefined;
    if (linkUserId !== undefined) {
      if (linkUserId === '' || linkUserId === null) {
        resolvedUserId = null; // unlink
      } else {
        const user = await this.prisma.user.findUnique({ where: { id: linkUserId } });
        if (!user) throw new BadRequestException('Specified user not found');
        const already = await this.prisma.employee.findFirst({
          where: { userId: linkUserId, NOT: { id } },
        });
        if (already) throw new BadRequestException(`This user is already linked to employee ${already.code}`);
        resolvedUserId = linkUserId;
      }
    }

    // sync ชื่อไป user ที่ผูกกัน เพื่อให้ตรงกับหน้า /users (ข้ามถ้ากำลัง unlink)
    const nameSyncUserId = resolvedUserId !== undefined ? resolvedUserId : emp.userId;
    if (rest.name !== undefined && nameSyncUserId) {
      await this.prisma.user.update({ where: { id: nameSyncUserId }, data: { name: rest.name } });
    }

    // teamId '' -> null
    const data = {
      ...rest,
      teamId: dto.teamId === '' ? null : dto.teamId,
      ...(resolvedUserId !== undefined ? { userId: resolvedUserId } : {}),
    };
    return this.prisma.employee.update({ where: { id }, data });
  }

  // กันล็อกเอาต์: ห้ามปิด/ลบเฉพาะ (1) บัญชี admin หลักสำหรับกู้คืน (2) ตัวเอง
  private assertCanDisable(
    emp: { userId?: string | null; user?: { email?: string } | null },
    action: string,
    currentUserId?: string,
  ) {
    const primaryAdminEmail = process.env.SEED_ADMIN_EMAIL || 'admin@example.com';
    if (emp.user?.email === primaryAdminEmail) {
      throw new BadRequestException(`Cannot ${action} the primary admin account (${primaryAdminEmail})`);
    }
    if (currentUserId && emp.userId && emp.userId === currentUserId) {
      throw new BadRequestException(`Cannot ${action} your own account`);
    }
  }

  // เปิด/ปิดการใช้งาน sale (soft disable) — ปิดทั้ง employee และบัญชี login
  // เมื่อปิดใช้งาน: คืน agency ที่ดูแล (ปลด assignment) + ยกเลิกงานที่ยังไม่ทำ
  async setActive(id: string, isActive: boolean, currentUserId?: string) {
    const emp = await this.get(id);
    if (!isActive) this.assertCanDisable(emp, 'ปิดใช้งาน', currentUserId);
    let returnedAgencies = 0;
    await this.prisma.$transaction(async (tx) => {
      await tx.employee.update({ where: { id }, data: { isActive } });
      if (emp.userId) {
        await tx.user.update({ where: { id: emp.userId }, data: { isActive } });
      }
      if (!isActive) {
        returnedAgencies = await this.releaseAgenciesTx(tx, id);
      }
      // housekeeping: ล้างแผนเยี่ยม auto-gen ที่ถูก cancel ค้าง (จากพฤติกรรมเดิม)
      await tx.visitPlan.deleteMany({
        where: { employeeId: id, status: 'cancelled', note: { contains: '[AssignmentPlan:' } },
      });
    });
    return { ok: true, id, isActive, returnedAgencies };
  }

  // ปลด agency ทั้งหมดของพนักงานคืน pool (ใน transaction) — คืนจำนวนที่ปลด
  private async releaseAgenciesTx(tx: any, id: string): Promise<number> {
    const r = await tx.agencyAssignment.updateMany({
      where: { employeeId: id, isActive: true },
      data: { isActive: false },
    });
    // ลบแผนเยี่ยม auto-gen ที่ยังไม่ได้ทำ + task อัตโนมัติที่ยัง pending (ไม่ทิ้ง residue)
    await tx.visitPlan.deleteMany({
      where: { employeeId: id, status: 'pending', note: { contains: '[AssignmentPlan:' } },
    });
    await tx.task.deleteMany({
      where: { assignedToId: id, tag: 'visit', status: 'pending' },
    });
    return r.count;
  }

  // Reset/ปลด agency ทั้งหมดของเซลคืน pool โดยไม่ปิดใช้งาน (เซลยัง active)
  async releaseAgencies(id: string) {
    await this.get(id);
    let returnedAgencies = 0;
    await this.prisma.$transaction(async (tx) => {
      returnedAgencies = await this.releaseAgenciesTx(tx, id);
      // ล้าง residue ที่ถูก cancel ค้าง
      await tx.visitPlan.deleteMany({
        where: { employeeId: id, status: 'cancelled', note: { contains: '[AssignmentPlan:' } },
      });
    });
    return { ok: true, id, returnedAgencies };
  }

  async delete(id: string, currentUserId?: string) {
    const emp = await this.get(id);
    this.assertCanDisable(emp, 'ลบ', currentUserId);

    // ลบ child records ที่ FK ไม่มี cascade ก่อน (best-effort — ข้ามตารางที่ยังไม่มีจริงใน DB)
    // (ที่มี cascade: assignments, visitPlans, checkins, tasks, monthlyPlans, kpiTargets,
    //  dailySchedules, planVersionItems, leaveRequests, notificationLogs → ลบอัตโนมัติ;
    //  Agency addedBy/closer, PR responsible, lead assignedTo → SetNull)
    const clear = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (e: any) {
        // P2021 = ตารางไม่มีในฐานข้อมูล (ไม่มี FK มา block อยู่แล้ว) → ข้ามได้
        if (e?.code === 'P2021' || /does not exist/i.test(String(e?.message))) return;
        throw e;
      }
    };
    await clear(() => this.prisma.documentRecord.deleteMany({ where: { employeeId: id } }));
    await clear(() => this.prisma.expenseReport.deleteMany({ where: { employeeId: id } }));
    await clear(() => this.prisma.trainingRecord.deleteMany({ where: { employeeId: id } }));
    await clear(() => this.prisma.employeeEvaluation.deleteMany({ where: { employeeId: id } }));
    await clear(() => this.prisma.broadcastRecipient.deleteMany({ where: { employeeId: id } }));
    await clear(() => this.prisma.calendarEvent.deleteMany({ where: { employeeId: id } }));
    await clear(() => this.prisma.goFiveAppointment.deleteMany({ where: { employeeId: id } }));

    try {
      await this.prisma.employee.delete({ where: { id } });
    } catch (e: any) {
      if (e?.code === 'P2003') {
        throw new BadRequestException(
          'ลบไม่ได้เพราะพนักงานมีข้อมูลอ้างอิงอยู่ กรุณาใช้ปุ่ม Disable แทน',
        );
      }
      throw e;
    }
    // ลบบัญชี login ที่ผูกไว้ (ถ้ามี) เพื่อไม่ให้ล็อกอินได้อีก
    if (emp.userId) {
      await this.prisma.user.delete({ where: { id: emp.userId } }).catch(() => {});
    }
    return { ok: true };
  }
}
