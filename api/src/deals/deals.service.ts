import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

/**
 * Deals = Booking ที่ขยายให้ครอบคลุมต้นน้ำ (Open → … → Completed)
 * ใช้ `Booking.status` เป็น stage ตัวเดียว ไม่มีฟิลด์ stage ซ้ำ → ไม่ต้อง sync
 */
@Injectable()
export class DealsService {
  private readonly logger = new Logger(DealsService.name);

  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private realtime: RealtimeGateway,
  ) {}

  private isManager(user: RequestUser) {
    const roles = ['manager', 'super_admin', 'admin', 'closer'];
    return roles.includes(user.role) || roles.includes(user.activeRole);
  }

  // ── Stages (ปรับเองได้) ────────────────────────────────────────────────
  listStages() {
    return this.prisma.dealStage.findMany({ orderBy: { sortOrder: 'asc' } });
  }

  async createStage(userId: string, dto: { key?: string; label: string; color?: string; sortOrder?: number; isWon?: boolean; isLost?: boolean }) {
    if (!dto.label?.trim()) throw new BadRequestException('ต้องมีชื่อ stage');
    const key = (dto.key || dto.label).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!key) throw new BadRequestException('ชื่อ stage ไม่ถูกต้อง');
    const exists = await this.prisma.dealStage.findUnique({ where: { key } });
    if (exists) throw new BadRequestException(`มี stage "${key}" อยู่แล้ว`);
    const last = await this.prisma.dealStage.findFirst({ orderBy: { sortOrder: 'desc' }, select: { sortOrder: true } });
    const created = await this.prisma.dealStage.create({
      data: {
        key, label: dto.label.trim(), color: dto.color || '#64748B',
        sortOrder: dto.sortOrder ?? (last?.sortOrder ?? 0) + 10,
        isWon: !!dto.isWon, isLost: !!dto.isLost,
      },
    });
    void this.audit.log(userId, 'create', 'deal_stage', created.id, { after: { key, label: created.label } });
    return created;
  }

  async updateStage(userId: string, id: string, dto: any) {
    const before = await this.prisma.dealStage.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('ไม่พบ stage');
    const data: any = {};
    for (const k of ['label', 'color', 'sortOrder', 'isWon', 'isLost', 'isActive'] as const) {
      if (dto[k] !== undefined) data[k] = dto[k];
    }
    const updated = await this.prisma.dealStage.update({ where: { id }, data });
    void this.audit.log(userId, 'update', 'deal_stage', id, { before: { label: before.label }, after: data });
    return updated;
  }

  async removeStage(userId: string, id: string) {
    const stage = await this.prisma.dealStage.findUnique({ where: { id } });
    if (!stage) throw new NotFoundException('ไม่พบ stage');
    // มีดีลค้างอยู่ → ห้ามลบ ไม่งั้นดีลจะหลุดจากบอร์ด
    const used = await this.prisma.booking.count({ where: { status: stage.key, deletedAt: null } });
    if (used > 0) throw new BadRequestException(`ลบไม่ได้ — มี ${used} ดีลอยู่ใน stage นี้ ย้ายดีลออกก่อน`);
    await this.prisma.dealStage.delete({ where: { id } });
    void this.audit.log(userId, 'delete', 'deal_stage', id, { before: { key: stage.key, label: stage.label } });
    return { ok: true };
  }

  // ── ตัวเลือกฟิลเตอร์ (เฉพาะที่มีจริงบนบอร์ด) ──────────────────────────────
  async meta(user: RequestUser) {
    const where: any = { deletedAt: null };
    if (!this.isManager(user)) where.OR = [{ saleId: user.id }, { closerId: user.id }, { createdById: user.id }];
    const deals = await this.prisma.booking.findMany({
      where,
      select: { saleId: true, closerId: true, agencyId: true, projectName: true, interestedProjects: true, labels: true },
      take: 2000,
    });

    const userIds = [...new Set(deals.flatMap((d) => [d.saleId, d.closerId]).filter(Boolean))] as string[];
    const agencyIds = [...new Set(deals.map((d) => d.agencyId).filter(Boolean))] as string[];
    const projects = new Set<string>();
    const labels = new Set<string>();
    for (const d of deals) {
      if (d.projectName) projects.add(d.projectName);
      for (const p of d.interestedProjects ?? []) projects.add(p);
      for (const l of d.labels ?? []) labels.add(l);
    }
    const [users, agencies] = await Promise.all([
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, role: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
    ]);
    return {
      owners: users.sort((a, b) => a.name.localeCompare(b.name)),
      agencies: agencies.sort((a, b) => a.name.localeCompare(b.name)),
      projects: [...projects].sort(),
      labels: [...labels].sort(),
    };
  }

  // ── Kanban board ───────────────────────────────────────────────────────
  async board(user: RequestUser, f: { owner?: string; saleId?: string; closerId?: string; agencyId?: string; project?: string; q?: string; label?: string; nextAction?: string }) {
    const stages = await this.prisma.dealStage.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } });

    const where: any = { deletedAt: null }; // ดีลที่ถูกลบไม่ขึ้นบอร์ดและไม่ถูกนับในยอด
    const and: any[] = [];
    if (!this.isManager(user)) and.push({ OR: [{ saleId: user.id }, { closerId: user.id }, { createdById: user.id }] });
    if (f.owner) and.push({ OR: [{ saleId: f.owner }, { closerId: f.owner }] }); // owner = sale หรือ closer
    if (f.saleId) where.saleId = f.saleId;
    if (f.closerId) where.closerId = f.closerId;
    if (f.agencyId) where.agencyId = f.agencyId;
    if (and.length) where.AND = and; // RBAC + owner filter (ประกอบกับ project/q ด้านล่าง)
    if (f.label) where.labels = { has: f.label };
    if (f.project) {
      where.AND = [...(where.AND ?? []), { OR: [{ projectName: { contains: f.project, mode: 'insensitive' } }, { interestedProjects: { has: f.project } }] }];
    }
    if (f.q) {
      // ค้นได้ทั้งชื่อลูกค้า / ชื่อดีล / เลขดีล / เบอร์ (สเปกข้อ 13)
      const terms = f.q.toLowerCase().split(/\s+/).filter(Boolean);
      where.AND = [
        ...(where.AND ?? []),
        ...terms.map((t) => ({
          OR: [
            { customerName: { contains: t, mode: 'insensitive' } },
            { dealName: { contains: t, mode: 'insensitive' } },
            { bookingNo: { contains: t, mode: 'insensitive' } },
            { customerPhone: { contains: t } },
            { projectName: { contains: t, mode: 'insensitive' } },
          ],
        })),
      ];
    }
    const now = new Date();
    if (f.nextAction === 'overdue') where.nextFollowUpAt = { lt: now };
    else if (f.nextAction === 'upcoming') where.nextFollowUpAt = { gte: now };
    else if (f.nextAction === 'none') where.nextFollowUpAt = null;

    const deals = await this.prisma.booking.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 1000 });

    // ชื่อ sale/closer/agency
    const userIds = [...new Set(deals.flatMap((d) => [d.saleId, d.closerId]).filter(Boolean))] as string[];
    const agencyIds = [...new Set(deals.map((d) => d.agencyId).filter(Boolean))] as string[];
    const [users, agencies] = await Promise.all([
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
      agencyIds.length ? this.prisma.agency.findMany({ where: { id: { in: agencyIds } }, select: { id: true, name: true } }) : [],
    ]);
    const uName = new Map(users.map((u) => [u.id, u.name]));
    const aName = new Map(agencies.map((a) => [a.id, a.name]));

    const card = (d: (typeof deals)[number]) => ({
      id: d.id, bookingNo: d.bookingNo, dealName: d.dealName, stage: d.status,
      customerName: d.customerName, customerPhone: d.customerPhone,
      agencyId: d.agencyId, agencyName: d.agencyId ? aName.get(d.agencyId) ?? null : null,
      projects: [...new Set([...(d.interestedProjects ?? []), ...(d.projectName ? [d.projectName] : [])])],
      saleId: d.saleId, saleName: d.saleId ? uName.get(d.saleId) ?? null : null,
      closerId: d.closerId, closerName: d.closerId ? uName.get(d.closerId) ?? null : null,
      unitCount: d.unitCount ?? 1,
      value: (d.sellingPrice ?? 0) - (d.discount ?? 0),
      labels: d.labels ?? [],
      probability: d.probability,
      nextFollowUpAt: d.nextFollowUpAt,
      overdue: !!d.nextFollowUpAt && d.nextFollowUpAt < now,
      updatedAt: d.updatedAt,
    });

    const byStage = new Map<string, ReturnType<typeof card>[]>();
    for (const d of deals) {
      if (!byStage.has(d.status)) byStage.set(d.status, []);
      byStage.get(d.status)!.push(card(d));
    }

    const columns = stages.map((s) => {
      const list = byStage.get(s.key) ?? [];
      return {
        ...s,
        deals: list,
        count: list.length,                                        // จำนวน deal
        units: list.reduce((n, d) => n + (d.unitCount || 0), 0),   // จำนวน unit
        value: list.reduce((n, d) => n + (d.value || 0), 0),       // มูลค่ารวม
      };
    });
    // ดีลที่ stage ไม่ตรงกับ column ไหนเลย (เช่น stage ถูกปิดใช้งาน) — อย่าให้หายเงียบ
    const known = new Set(stages.map((s) => s.key));
    const orphans = deals.filter((d) => !known.has(d.status)).map(card);

    return {
      columns,
      orphans,
      totals: {
        count: deals.length,
        units: deals.reduce((n, d) => n + (d.unitCount || 0), 0),
        value: deals.reduce((n, d) => n + ((d.sellingPrice ?? 0) - (d.discount ?? 0)), 0),
      },
    };
  }

  // ── ลากเปลี่ยน stage ────────────────────────────────────────────────────
  async moveStage(user: RequestUser, id: string, stage: string) {
    const target = await this.prisma.dealStage.findUnique({ where: { key: stage } });
    if (!target) throw new BadRequestException(`ไม่รู้จัก stage "${stage}"`);
    const before = await this.prisma.booking.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('ไม่พบดีล');
    if (!this.isManager(user) && before.saleId !== user.id && before.closerId !== user.id && before.createdById !== user.id) {
      throw new BadRequestException('ไม่ใช่ดีลของคุณ');
    }
    if (before.status === stage) return before;

    const updated = await this.prisma.booking.update({
      where: { id },
      data: { status: stage, stageChangedAt: new Date() },
    });
    // สเปกข้อ 28 — ทุกการเปลี่ยน stage ต้องบันทึกไว้ตรวจย้อนหลัง
    void this.audit.log(user.id, 'update', 'deal', id, {
      changes: ['stage'],
      before: { stage: before.status },
      after: { stage },
      remark: `ย้าย stage: ${before.status} → ${stage}`,
    });
    this.realtime.emitChange('deals', { id });
    return updated;
  }

  // ── Deal detail + timeline ──────────────────────────────────────────────
  async detail(user: RequestUser, id: string) {
    const d = await this.prisma.booking.findUnique({ where: { id } });
    if (!d || d.deletedAt) throw new NotFoundException('ไม่พบดีล');
    if (!this.isManager(user) && d.saleId !== user.id && d.closerId !== user.id && d.createdById !== user.id) {
      throw new NotFoundException('ไม่พบดีล'); // ไม่บอกว่ามีอยู่ ถ้าไม่ใช่ของเขา
    }

    const userIds = [d.saleId, d.closerId, d.createdById, d.deletedById].filter(Boolean) as string[];
    const [stage, users, agency, tasks, logs] = await Promise.all([
      this.prisma.dealStage.findUnique({ where: { key: d.status } }),
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [],
      d.agencyId ? this.prisma.agency.findUnique({ where: { id: d.agencyId }, select: { id: true, name: true, code: true } }) : null,
      // งานที่ผูกกับดีลนี้ (รวม Next Follow-up ที่ระบบสร้างให้)
      this.prisma.task.findMany({ where: { dealId: id }, orderBy: { dueDate: 'asc' } }),
      // timeline = audit log ของดีล (สร้าง/ย้าย stage/แก้ไข/ลบ)
      this.prisma.auditLog.findMany({
        where: { entity: 'deal', entityId: id },
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: { user: { select: { id: true, name: true } } },
      }),
    ]);
    const uName = new Map(users.map((u) => [u.id, u.name]));

    return {
      deal: {
        ...d,
        value: (d.sellingPrice ?? 0) - (d.discount ?? 0),
        stageLabel: stage?.label ?? d.status,
        saleName: d.saleId ? uName.get(d.saleId) ?? null : null,
        closerName: d.closerId ? uName.get(d.closerId) ?? null : null,
        agency,
      },
      tasks,
      timeline: logs.map((l) => ({
        id: l.id, action: l.action, at: l.createdAt,
        by: l.user?.name ?? null,
        detail: (l.metadata ?? null) as Record<string, unknown> | null,
      })),
    };
  }

  // ── แก้ไขข้อมูลดีล (objection, next follow-up, commission ฯลฯ) ──────────────
  async update(user: RequestUser, id: string, dto: Record<string, unknown>) {
    const before = await this.prisma.booking.findUnique({ where: { id } });
    if (!before || before.deletedAt) throw new NotFoundException('ไม่พบดีล');
    if (!this.isManager(user) && before.saleId !== user.id && before.closerId !== user.id && before.createdById !== user.id) {
      throw new BadRequestException('ไม่ใช่ดีลของคุณ');
    }

    const num = (v: unknown) => (v === '' || v == null ? null : Number(v));
    const str = (v: unknown) => (v == null ? null : String(v).trim() || null);
    const data: Record<string, unknown> = {};
    const changes: string[] = [];
    const set = (k: string, v: unknown) => {
      if (dto[k] === undefined) return;
      data[k] = v;
      if ((before as any)[k] !== v) changes.push(k);
    };
    set('dealName', str(dto.dealName));
    set('objection', str(dto.objection));
    set('probabilityNote', str(dto.probabilityNote));
    set('customerPhone', str(dto.customerPhone));
    set('closerId', str(dto.closerId));
    set('probability', num(dto.probability));
    set('commissionPct', num(dto.commissionPct));
    set('cashback', num(dto.cashback));
    set('cashBonus', num(dto.cashBonus));
    set('unitCount', dto.unitCount === undefined ? undefined : Math.max(1, Number(dto.unitCount) || 1));
    if (dto.labels !== undefined) set('labels', Array.isArray(dto.labels) ? dto.labels.map(String) : []);
    if (dto.interestedProjects !== undefined) set('interestedProjects', Array.isArray(dto.interestedProjects) ? dto.interestedProjects.map(String) : []);
    if (dto.nextFollowUpAt !== undefined) set('nextFollowUpAt', dto.nextFollowUpAt ? new Date(dto.nextFollowUpAt as string) : null);

    if (!changes.length) return this.detail(user, id);

    const updated = await this.prisma.booking.update({ where: { id }, data });

    // Next Follow-up → สร้าง/อัปเดต Task อัตโนมัติ (สเปกข้อ 8)
    if (changes.includes('nextFollowUpAt')) {
      await this.syncFollowUpTask(user, updated).catch((e) =>
        this.logger.warn(`syncFollowUpTask(${id}) failed: ${(e as Error).message}`),
      );
    }

    void this.audit.log(user.id, 'update', 'deal', id, {
      changes,
      before: Object.fromEntries(changes.map((k) => [k, (before as any)[k]])),
      after: Object.fromEntries(changes.map((k) => [k, (data as any)[k]])),
    });
    this.realtime.emitChange('deals', { id });
    return this.detail(user, id);
  }

  /**
   * ผูก Next Follow-up ของดีลกับ Task 1 ใบ (ต่อดีล)
   * - เจ้าของงาน = Employee ของ sale (ถ้าไม่มี ใช้ของผู้แก้ไข) — ถ้าไม่มี Employee เลย ข้าม
   * - ล้างวันนัด → cancel Task ที่ค้าง
   */
  private async syncFollowUpTask(user: RequestUser, deal: { id: string; nextFollowUpAt: Date | null; saleId: string | null; agencyId: string | null; customerName: string | null; bookingNo: string | null }) {
    const existing = await this.prisma.task.findFirst({
      where: { dealId: deal.id, type: 'auto', status: { notIn: ['done', 'cancelled'] } },
      orderBy: { createdAt: 'desc' },
    });

    if (!deal.nextFollowUpAt) {
      if (existing) await this.prisma.task.update({ where: { id: existing.id }, data: { status: 'cancelled', reason: 'ยกเลิกนัดติดตามดีล' } });
      return;
    }

    // หา Employee เจ้าของงาน: sale ก่อน แล้วค่อยผู้แก้ไข
    const ownerUserIds = [deal.saleId, user.id].filter(Boolean) as string[];
    const emp = ownerUserIds.length
      ? await this.prisma.employee.findFirst({ where: { userId: { in: ownerUserIds } }, select: { id: true, userId: true } })
      : null;
    if (!emp) return; // ไม่มี Employee ผูก → สร้าง Task ไม่ได้ (ดีลยังบันทึกวันนัดไว้ปกติ)

    const title = `ติดตามดีล: ${deal.customerName || deal.bookingNo || 'ไม่มีชื่อ'}`;
    if (existing) {
      await this.prisma.task.update({
        where: { id: existing.id },
        data: { dueDate: deal.nextFollowUpAt, title, assignedToId: emp.id, assigneeIds: [emp.id] },
      });
    } else {
      await this.prisma.task.create({
        data: {
          title, type: 'auto', tag: 'followup', status: 'pending',
          dueDate: deal.nextFollowUpAt, assignedToId: emp.id, assigneeIds: [emp.id],
          agencyId: deal.agencyId, customerName: deal.customerName, dealId: deal.id,
          createdById: user.id,
        },
      });
    }
  }

  /**
   * ลบดีล — soft delete เท่านั้น (manager ขึ้นไป)
   * แถวยังอยู่ในฐานเพื่อตรวจย้อนหลังได้ว่าใครลบและลบอะไรไป แต่ไม่ขึ้น board/report
   */
  async remove(user: RequestUser, id: string, reason?: string) {
    const before = await this.prisma.booking.findUnique({ where: { id } });
    if (!before) throw new NotFoundException('ไม่พบดีล');
    if (before.deletedAt) return { ok: true, alreadyDeleted: true };
    await this.prisma.booking.update({
      where: { id },
      data: { deletedAt: new Date(), deletedById: user.id },
    });
    void this.audit.log(user.id, 'delete', 'deal', id, {
      before: {
        stage: before.status, bookingNo: before.bookingNo,
        customerName: before.customerName, value: (before.sellingPrice ?? 0) - (before.discount ?? 0),
      },
      remark: reason ? `ลบดีล: ${reason}` : 'ลบดีล',
    });
    this.realtime.emitChange('deals', { id });
    return { ok: true };
  }
}
