import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** ตารางงาน/วันหยุดพนักงาน — Staff Calendar (Admin จัดการรวมหน้าเดียว) */
@Injectable()
export class StaffScheduleService {
  constructor(private prisma: PrismaService) {}

  private day(d: string): Date {
    return new Date(`${String(d).slice(0, 10)}T00:00:00.000Z`);
  }

  async list(from?: string, to?: string) {
    const where: any = {};
    if (from || to) {
      where.date = {
        ...(from ? { gte: this.day(from) } : {}),
        ...(to ? { lte: this.day(to) } : {}),
      };
    }
    const rows = await this.prisma.staffSchedule.findMany({ where, orderBy: { date: 'asc' }, take: 5000 });

    const rangeWhere: any = {};
    if (from || to) rangeWhere.date = { ...(from ? { gte: this.day(from) } : {}), ...(to ? { lte: this.day(to) } : {}) };

    // วันลาที่อนุมัติแล้ว (LeaveRequest) → แสดงเป็น Day Off ด้วย (read-only, จัดการที่หน้า Leave)
    const leaveWhere: any = { status: 'approved' };
    if (from) leaveWhere.endDate = { gte: this.day(from) };
    if (to) leaveWhere.startDate = { lte: this.day(to) };
    const [leaves, empHols, companyHols] = await Promise.all([
      this.prisma.leaveRequest.findMany({ where: leaveWhere, take: 3000 }).catch(() => [] as any[]),
      // Manage Day Off (per-employee) — EmployeeHoliday จากโมดูล scheduling
      this.prisma.employeeHoliday.findMany({ where: rangeWhere, take: 5000 }).catch(() => [] as any[]),
      // วันหยุดบริษัท (WorkCalendar isHoliday)
      this.prisma.workCalendar.findMany({ where: { ...rangeWhere, isHoliday: true }, take: 2000 }).catch(() => [] as any[]),
    ]);

    const empIds = [...new Set([...rows.map((r) => r.employeeId), ...leaves.map((l) => l.employeeId), ...empHols.map((h) => h.employeeId)])];
    const emps = empIds.length
      ? await this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } })
      : [];
    const name = new Map(emps.map((e) => [e.id, e.name]));

    const out: any[] = rows.map((r) => ({
      id: r.id, employeeId: r.employeeId, employeeName: name.get(r.employeeId) ?? '—',
      date: r.date.toISOString().slice(0, 10), type: r.type,
      startTime: r.startTime, endTime: r.endTime, note: r.note, source: 'schedule',
    }));

    const fromD = from ? this.day(from) : null;
    const toD = to ? this.day(to) : null;
    for (const lv of leaves) {
      const end = new Date(lv.endDate);
      for (const d = new Date(lv.startDate); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
        if (fromD && d < fromD) continue;
        if (toD && d > toD) continue;
        const ds = d.toISOString().slice(0, 10);
        out.push({
          id: `leave:${lv.id}:${ds}`, employeeId: lv.employeeId, employeeName: name.get(lv.employeeId) ?? '—',
          date: ds, type: 'day_off', startTime: null, endTime: null,
          note: `Leave: ${lv.leaveType}${lv.reason ? ` — ${lv.reason}` : ''}`, source: 'leave',
        });
      }
    }
    // Manage Day Off (per-employee) — EmployeeHoliday
    for (const h of empHols) {
      const ds = new Date(h.date).toISOString().slice(0, 10);
      out.push({
        id: `emphol:${h.id}`, employeeId: h.employeeId, employeeName: name.get(h.employeeId) ?? '—',
        date: ds, type: 'day_off', startTime: null, endTime: null,
        note: h.note ? `Day Off: ${h.note}` : 'Day Off', source: 'manage_day_off',
      });
    }
    // วันหยุดบริษัท (WorkCalendar isHoliday) — company-wide
    for (const c of companyHols) {
      const ds = new Date(c.date).toISOString().slice(0, 10);
      out.push({
        id: `workcal:${c.id}`, employeeId: '', employeeName: 'Company',
        date: ds, type: 'holiday', startTime: null, endTime: null,
        note: c.note || 'Company Holiday', source: 'company_holiday',
      });
    }
    return out;
  }

  async create(userId: string, dto: any) {
    if (!dto.employeeId || !dto.date) throw new BadRequestException('employeeId and date are required');
    return this.prisma.staffSchedule.create({
      data: {
        employeeId: String(dto.employeeId),
        date: this.day(dto.date),
        type: dto.type === 'day_off' ? 'day_off' : 'working',
        startTime: dto.startTime || null,
        endTime: dto.endTime || null,
        note: dto.note || null,
        createdById: userId,
      },
    });
  }

  async update(id: string, dto: any) {
    const row = await this.prisma.staffSchedule.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Schedule not found');
    const data: any = {};
    if (dto.employeeId !== undefined) data.employeeId = String(dto.employeeId);
    if (dto.date !== undefined) data.date = this.day(dto.date);
    if (dto.type !== undefined) data.type = dto.type === 'day_off' ? 'day_off' : 'working';
    if (dto.startTime !== undefined) data.startTime = dto.startTime || null;
    if (dto.endTime !== undefined) data.endTime = dto.endTime || null;
    if (dto.note !== undefined) data.note = dto.note || null;
    return this.prisma.staffSchedule.update({ where: { id }, data });
  }

  async remove(id: string) {
    await this.prisma.staffSchedule.delete({ where: { id } }).catch(() => {});
    return { ok: true };
  }
}
