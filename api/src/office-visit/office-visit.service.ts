import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AuditService } from '../audit/audit.service';
import { WorkflowService } from '../automation/automation.service';

const ADMIN_ROLES = ['manager', 'super_admin', 'admin'];

export const VISIT_PURPOSES = ['walk_in', 'appointment', 'payment', 'document', 'inspection', 'other'] as const;
export const VISIT_LOCATIONS = ['office', 'project', 'branch'] as const;

@Injectable()
export class OfficeVisitService {
  constructor(
    private readonly db: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly audit: AuditService,
    private readonly wf: WorkflowService,
  ) {}

  private async genVisitNo(): Promise<string> {
    const d = new Date();
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const prefix = `OV-${ymd}-`;
    const count = await this.db.officeVisit.count({ where: { visitNo: { startsWith: prefix } } });
    return `${prefix}${String(count + 1).padStart(3, '0')}`;
  }

  // resolve ชื่อ agency + sale ให้ชุด record (ไม่มี FK จึง query แยก)
  private async decorate(rows: any[]) {
    const agIds = [...new Set(rows.map((r) => r.agencyId).filter(Boolean) as string[])];
    const saleIds = [...new Set([
      ...rows.map((r) => r.saleId).filter(Boolean),
      ...rows.map((r) => r.createdById).filter(Boolean),
    ] as string[])];
    const [ags, users] = await Promise.all([
      agIds.length ? this.db.agency.findMany({ where: { id: { in: agIds } }, select: { id: true, name: true, code: true } }) : [],
      saleIds.length ? this.db.user.findMany({ where: { id: { in: saleIds } }, select: { id: true, name: true } }) : [],
    ]);
    const agMap = new Map(ags.map((a) => [a.id, a]));
    const uMap = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      ...r,
      photos: Array.isArray(r.photos) ? r.photos : [],
      photoCount: Array.isArray(r.photos) ? r.photos.length : 0,
      agencyName: r.agencyId ? agMap.get(r.agencyId)?.name ?? null : null,
      agencyCode: r.agencyId ? agMap.get(r.agencyId)?.code ?? null : null,
      saleName: r.saleId ? uMap.get(r.saleId) ?? null : null,
      createdByName: r.createdById ? uMap.get(r.createdById) ?? null : null,
    }));
  }

  async create(userId: string, dto: any) {
    const visitNo = await this.genVisitNo();
    const created = await this.db.officeVisit.create({
      data: {
        visitNo,
        visitAt: dto.visitAt ? new Date(dto.visitAt) : new Date(),
        customerName: dto.customerName || 'ลูกค้า Walk-in',
        customerPhone: dto.customerPhone || null,
        leadId: dto.leadId || null,
        agencyId: dto.agencyId || null,
        saleId: dto.saleId || userId,
        createdById: userId,
        purpose: dto.purpose || 'walk_in', // free string — เก็บได้หลายหัวข้อ (comma) จากลิสต์ Office
        location: VISIT_LOCATIONS.includes(dto.location) ? dto.location : 'office',
        locationDetail: dto.locationDetail || null,
        note: dto.note || null,
        result: dto.result || null,
        nextAction: dto.nextAction || null,
        nextVisitDate: dto.nextVisitDate ? new Date(dto.nextVisitDate) : null,
        status: dto.status === 'completed' ? 'completed' : 'checked_in',
        photos: (Array.isArray(dto.photos) ? dto.photos : []) as never,
      },
    });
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
      }
    }

    // Convert from Lead → Customer Visit: timeline + อัปเดต last contacted (WF10)
    if (created.leadId) {
      await this.wf.addTimeline('lead', created.leadId, 'visit', `Customer Visit: ${created.customerName}`, { actorId: userId }).catch(() => {});
      await this.db.customerLead.update({ where: { id: created.leadId }, data: { lastContactedAt: new Date() } }).catch(() => {});
    }

    this.realtime.emitChange('appointments', { agencyId: created.agencyId ?? undefined });
    void this.audit.log(userId, 'create', 'office_visit', created.id, {
      visitNo: created.visitNo,
      purpose: created.purpose,
      agencyId: created.agencyId,
      customerName: created.customerName,
    });
    return (await this.decorate([created]))[0];
  }

  async list(
    userId: string,
    role: string,
    q: { from?: string; to?: string; saleId?: string; agencyId?: string; purpose?: string; status?: string; search?: string; limit?: string },
  ) {
    const isAdmin = ADMIN_ROLES.includes(role);
    const where: any = {};
    if (!isAdmin) where.OR = [{ saleId: userId }, { createdById: userId }];
    else if (q.saleId) where.saleId = q.saleId;
    if (q.agencyId) where.agencyId = q.agencyId;
    if (q.purpose) where.purpose = q.purpose;
    if (q.status) where.status = q.status;
    if (q.from || q.to) {
      where.visitAt = {};
      if (q.from) where.visitAt.gte = new Date(q.from + 'T00:00:00+07:00');
      if (q.to) where.visitAt.lte = new Date(q.to + 'T23:59:59+07:00');
    }
    if (q.search) {
      where.AND = [{ OR: [
        { customerName: { contains: q.search, mode: 'insensitive' } },
        { visitNo: { contains: q.search, mode: 'insensitive' } },
        { note: { contains: q.search, mode: 'insensitive' } },
      ] }];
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
  private async assertOfficeVisitAccess(row: { createdById?: string | null; saleId?: string | null }, userId: string, role: string) {
    if (ADMIN_ROLES.includes(role)) return;
    if (row.createdById === userId || row.saleId === userId) return;
    const emp = await this.db.employee.findFirst({ where: { userId }, select: { position: true } }).catch(() => null);
    const isManagerUp = emp && ['agency_support_manager', 'businessman'].includes(emp.position as string);
    if (!isManagerUp) throw new ForbiddenException('You can only access your own office visits');
  }

  async findOne(id: string, userId?: string, role?: string) {
    const row = await this.db.officeVisit.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Office visit not found');
    if (userId) await this.assertOfficeVisitAccess(row, userId, role ?? '');
    return (await this.decorate([row]))[0];
  }

  async update(id: string, userId: string, role: string, dto: any) {
    const row = await this.db.officeVisit.findUnique({ where: { id } });
    if (!row) throw new NotFoundException();
    await this.assertOfficeVisitAccess(row, userId, role);
    const {
      id: _id, visitNo: _vn, createdById: _cb, createdAt: _ca, updatedAt: _ua,
      agencyName: _an, saleName: _sn, createdByName: _cbn, photoCount: _pc,
      reportStatus, // ไม่ใช่คอลัมน์ของ visit — เขียนลงที่ lead แทน
      ...data
    } = dto;
    const updated = await this.db.officeVisit.update({
      where: { id },
      data: {
        ...data,
        visitAt: data.visitAt ? new Date(data.visitAt) : undefined,
        nextVisitDate: data.nextVisitDate ? new Date(data.nextVisitDate) : undefined,
        photos: data.photos !== undefined ? (Array.isArray(data.photos) ? data.photos : []) : undefined,
      },
    });
    // Report Status → เขียนลงที่ lead ที่ผูก (หรือจับคู่ด้วยเบอร์) เหมือนตอนสร้าง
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
      if (leadId) await this.db.customerLead.update({ where: { id: leadId }, data: { reportStatus: String(reportStatus) } }).catch(() => {});
    }
    this.realtime.emitChange('appointments', { agencyId: updated.agencyId ?? undefined });
    void this.audit.log(userId, 'update', 'office_visit', id, { changes: Object.keys(data) });
    return (await this.decorate([updated]))[0];
  }

  async complete(id: string, userId: string, role?: string) {
    const row = await this.db.officeVisit.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Office visit not found');
    await this.assertOfficeVisitAccess(row, userId, role ?? '');
    const updated = await this.db.officeVisit.update({ where: { id }, data: { status: 'completed' } });
    this.realtime.emitChange('appointments', { agencyId: updated.agencyId ?? undefined });
    void this.audit.log(userId, 'update', 'office_visit', id, { changes: ['status'], status: 'completed' });
    return (await this.decorate([updated]))[0];
  }

  async remove(id: string, userId: string) {
    await this.db.officeVisit.delete({ where: { id } });
    this.realtime.emitChange('appointments');
    void this.audit.log(userId, 'delete', 'office_visit', id, {});
    return { ok: true };
  }
}
