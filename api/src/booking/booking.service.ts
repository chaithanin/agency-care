import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { AuditService } from '../audit/audit.service';

// ลำดับ workflow: reserve → booking → deposit → contract → transfer → completed
export const BOOKING_STAGES = ['reserve', 'booking', 'deposit', 'contract', 'transfer', 'completed'] as const;

@Injectable()
export class BookingService {
  constructor(
    private prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private isManager(user: RequestUser) {
    const roles = ['manager', 'super_admin', 'admin', 'closer'];
    return roles.includes(user.role) || roles.includes(user.activeRole);
  }

  private async genBookingNo() {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    const prefix = `BK-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
    const count = await this.prisma.booking.count({ where: { bookingNo: { startsWith: prefix } } });
    return `${prefix}-${p(count + 1)}`;
  }

  async list(user: RequestUser, params: { status?: string }) {
    const where: Record<string, unknown> = {};
    if (params.status) where.status = params.status;
    // RBAC: sales เห็นเฉพาะของตัวเอง
    if (!this.isManager(user)) where.OR = [{ saleId: user.id }, { createdById: user.id }];
    const rows = await this.prisma.booking.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });

    // resolve ชื่อ agency / project / sale (ไม่มี relation ตรง — join เอง)
    const agencyIds = [...new Set(rows.map((r) => r.agencyId).filter(Boolean) as string[])];
    const projectIds = [...new Set(rows.map((r) => r.projectId).filter(Boolean) as string[])];
    const saleIds = [...new Set(rows.map((r) => r.saleId).filter(Boolean) as string[])];
    const [agencies, projects, sales] = await Promise.all([
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
      projectIds.length ? this.prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }) : [],
      saleIds.length ? this.prisma.user.findMany({ where: { id: { in: saleIds } }, select: { id: true, name: true } }) : [],
    ]);
    const aMap = new Map(agencies.map((a) => [a.id, a.name]));
    const pMap = new Map(projects.map((p) => [p.id, p.name]));
    const sMap = new Map(sales.map((s) => [s.id, s.name]));
    return rows.map((r) => ({
      ...r,
      agencyName: r.agencyId ? aMap.get(r.agencyId) ?? null : null,
      projectDisplay: r.projectId ? pMap.get(r.projectId) ?? null : r.projectName,
      saleName: r.saleId ? sMap.get(r.saleId) ?? null : null,
    }));
  }

  async create(user: RequestUser, body: Record<string, unknown>) {
    const bookingNo = await this.genBookingNo();
    const num = (v: unknown) => (v === '' || v == null ? null : Number(v));
    const b = await this.prisma.booking.create({
      data: {
        bookingNo,
        status: (body.status as string) || 'reserve',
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
        saleId: (body.saleId as string) || user.id,
        bookingFee: num(body.bookingFee),
        deposit: num(body.deposit),
        paymentMethod: (body.paymentMethod as string) || null,
        bookingDate: body.bookingDate ? new Date(body.bookingDate as string) : null,
        expireDate: body.expireDate ? new Date(body.expireDate as string) : null,
        note: (body.note as string) || null,
        createdById: user.id,
      },
    });
    // ผูก + มาร์คห้องเป็น booked (ถ้าเลือกห้องจาก master)
    if (body.unitId) {
      await this.prisma.unit.update({ where: { id: body.unitId as string }, data: { status: 'booked', bookingId: b.id } }).catch(() => {});
    }
    await this.audit.log(user.id, 'create', 'booking', b.id, {
      after: { agency: b.agencyId, project: b.projectId ?? b.projectName, stage: b.status },
    });
    return b;
  }

  async update(id: string, body: Record<string, unknown>, userId?: string) {
    const data: Record<string, unknown> = { ...body };
    delete data.id; delete data.bookingNo; delete data.createdAt; delete data.updatedAt; delete data.createdById;
    delete data.agencyName; delete data.projectDisplay; delete data.saleName;
    for (const k of ['sellingPrice', 'discount', 'bookingFee', 'deposit']) if (k in data) data[k] = data[k] === '' || data[k] == null ? null : Number(data[k]);
    for (const k of ['bookingDate', 'expireDate']) if (data[k]) data[k] = new Date(data[k] as string);
    const b = await this.prisma.booking.update({ where: { id }, data: data as never });
    await this.audit.log(userId, 'update', 'booking', id, { changes: Object.keys(data) });
    return b;
  }

  // เลื่อนไปสถานะถัดไปใน workflow
  async advance(id: string, userId?: string) {
    const b = await this.prisma.booking.findUnique({ where: { id }, select: { status: true } });
    if (!b) throw new NotFoundException('ไม่พบ Booking');
    const idx = BOOKING_STAGES.indexOf(b.status as never);
    if (idx < 0 || idx >= BOOKING_STAGES.length - 1) throw new BadRequestException('อยู่สถานะสุดท้ายแล้ว');
    const nextStage = BOOKING_STAGES[idx + 1];
    const updated = await this.prisma.booking.update({ where: { id }, data: { status: nextStage } });
    await this.audit.log(userId, 'update', 'booking', id, { changes: ['stage'], stage: nextStage });
    return updated;
  }

  async cancel(id: string, lostReason?: string, userId?: string) {
    // คืนห้องเป็น available
    await this.prisma.unit.updateMany({ where: { bookingId: id }, data: { status: 'available', bookingId: null } }).catch(() => {});
    const b = await this.prisma.booking.update({ where: { id }, data: { status: 'cancelled', lostReason: lostReason || null } });
    // soft-cancel → action 'update'
    await this.audit.log(userId, 'update', 'booking', id, { status: 'cancelled', lostReason: lostReason || null });
    return b;
  }

  // ── Units (ห้อง) ──
  async unitProjects() {
    const rows = await this.prisma.unit.findMany({ select: { project: true }, distinct: ['project'], orderBy: { project: 'asc' } });
    return rows.map((r) => r.project);
  }

  async listUnits(params: { project?: string; status?: string; q?: string }) {
    const where: Record<string, unknown> = {};
    if (params.project) where.project = params.project;
    if (params.status) where.status = params.status;
    if (params.q) where.room = { contains: params.q, mode: 'insensitive' };
    return this.prisma.unit.findMany({ where, orderBy: [{ building: 'asc' }, { room: 'asc' }], take: 2000 });
  }

  async bulkImportUnits(rows: Record<string, unknown>[]) {
    let created = 0, updated = 0;
    for (const r of rows) {
      const project = String(r.project || '').trim();
      const room = String(r.room || '').trim();
      if (!project || !room) continue;
      const data = {
        building: (r.building as string) || null, floor: (r.floor as string) || null,
        roomType: (r.roomType as string) || null,
        status: (r.status as string) || 'available',
        size: (r.size as string) || null, view: (r.view as string) || null,
        priceTC: r.priceTC == null ? null : Number(r.priceTC),
        priceFQ: r.priceFQ == null ? null : Number(r.priceFQ),
        priceTQ: r.priceTQ == null ? null : Number(r.priceTQ),
        note: (r.note as string) || null,
      };
      const ex = await this.prisma.unit.findUnique({ where: { project_room: { project, room } } });
      if (ex) { await this.prisma.unit.update({ where: { id: ex.id }, data }); updated++; }
      else { await this.prisma.unit.create({ data: { project, room, ...data } }); created++; }
    }
    return { created, updated };
  }

  async summary(user: RequestUser) {
    const where: Record<string, unknown> = {};
    if (!this.isManager(user)) where.OR = [{ saleId: user.id }, { createdById: user.id }];
    const grouped = await this.prisma.booking.groupBy({ by: ['status'], where, _count: { _all: true } });
    const map: Record<string, number> = {};
    for (const g of grouped) map[g.status] = g._count._all;
    return map;
  }
}
