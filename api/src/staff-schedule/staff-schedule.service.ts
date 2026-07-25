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
    const empIds = [...new Set(rows.map((r) => r.employeeId))];
    const emps = empIds.length
      ? await this.prisma.employee.findMany({ where: { id: { in: empIds } }, select: { id: true, name: true } })
      : [];
    const name = new Map(emps.map((e) => [e.id, e.name]));
    return rows.map((r) => ({
      id: r.id, employeeId: r.employeeId, employeeName: name.get(r.employeeId) ?? '—',
      date: r.date.toISOString().slice(0, 10), type: r.type,
      startTime: r.startTime, endTime: r.endTime, note: r.note,
    }));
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
