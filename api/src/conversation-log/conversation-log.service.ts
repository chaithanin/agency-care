import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StorageService, UploadFile } from '../storage/storage.service';
import { RequestUser } from '../common/current-user.decorator';

interface LogDto {
  visitPlanId?: string;
  agencyId?: string;
  customerLeadId?: string;
  topic?: string;
  details?: string;
  customerNeeds?: string;
  result?: string;
  nextAction?: string;
  nextVisitDate?: string;
  attachments?: { url: string; name?: string }[];
}

const SNAP_FIELDS = ['topic', 'details', 'customerNeeds', 'result', 'nextAction', 'nextVisitDate', 'attachments'] as const;

@Injectable()
export class ConversationLogService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private storage: StorageService,
  ) {}

  private isAdmin(user: RequestUser) {
    const role = user.role ?? user.activeRole ?? '';
    return role === 'admin' || role === 'super_admin';
  }

  private snapshot(log: any) {
    const s: Record<string, unknown> = {};
    for (const f of SNAP_FIELDS) s[f] = log[f];
    return s;
  }

  async list(query: { visitPlanId?: string; agencyId?: string; customerLeadId?: string }) {
    const where: any = {};
    if (query.visitPlanId) where.visitPlanId = query.visitPlanId;
    if (query.agencyId) where.agencyId = query.agencyId;
    if (query.customerLeadId) where.customerLeadId = query.customerLeadId;
    const logs = await this.prisma.conversationLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 });
    // resolve author names
    const ids = [...new Set(logs.map((l) => l.authorId).filter(Boolean))];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    const nameById = new Map(users.map((u) => [u.id, u.name]));
    return logs.map((l) => ({ ...l, authorName: nameById.get(l.authorId) ?? '' }));
  }

  async create(user: RequestUser, dto: LogDto) {
    if (!dto.visitPlanId && !dto.agencyId && !dto.customerLeadId) {
      throw new BadRequestException('ต้องระบุ visitPlanId, agencyId หรือ customerLeadId อย่างน้อย 1 รายการ');
    }
    const data: any = {
      visitPlanId: dto.visitPlanId ?? null,
      agencyId: dto.agencyId ?? null,
      customerLeadId: dto.customerLeadId ?? null,
      authorId: user.id,
      topic: dto.topic ?? null,
      details: dto.details ?? null,
      customerNeeds: dto.customerNeeds ?? null,
      result: dto.result ?? null,
      nextAction: dto.nextAction ?? null,
      nextVisitDate: dto.nextVisitDate ? new Date(dto.nextVisitDate) : null,
      attachments: dto.attachments ?? [],
    };
    const log = await this.prisma.conversationLog.create({ data });
    // Version 0 = initial snapshot
    await this.prisma.conversationLogVersion.create({
      data: { logId: log.id, editorId: user.id, version: 0, snapshot: this.snapshot(log) as never },
    });
    void this.audit.log(user.id, 'create', 'conversation_log', log.id, { after: this.snapshot(log) });
    return log;
  }

  async update(user: RequestUser, id: string, dto: LogDto) {
    const log = await this.prisma.conversationLog.findUnique({ where: { id } });
    if (!log) throw new NotFoundException('ไม่พบบันทึกบทสนทนา');
    // Permission: author (own) or admin/super_admin (edit all). Manager = view only.
    if (log.authorId !== user.id && !this.isAdmin(user)) {
      throw new ForbiddenException('แก้ไขได้เฉพาะบันทึกของตนเอง (หรือ Admin)');
    }
    const patch: any = {};
    for (const f of ['topic', 'details', 'customerNeeds', 'result', 'nextAction'] as const) {
      if (dto[f] !== undefined) patch[f] = dto[f];
    }
    if (dto.nextVisitDate !== undefined) patch.nextVisitDate = dto.nextVisitDate ? new Date(dto.nextVisitDate) : null;
    if (dto.attachments !== undefined) patch.attachments = dto.attachments;
    patch.editCount = { increment: 1 };

    const updated = await this.prisma.conversationLog.update({ where: { id }, data: patch });
    // Save a new version snapshot (edit history — every edit)
    const nextVersion = (await this.prisma.conversationLogVersion.count({ where: { logId: id } }));
    await this.prisma.conversationLogVersion.create({
      data: { logId: id, editorId: user.id, version: nextVersion, snapshot: this.snapshot(updated) as never },
    });
    void this.audit.log(user.id, 'update', 'conversation_log', id, {
      before: this.snapshot(log), after: this.snapshot(updated),
    });
    return updated;
  }

  async versions(id: string) {
    const rows = await this.prisma.conversationLogVersion.findMany({ where: { logId: id }, orderBy: { version: 'desc' } });
    const ids = [...new Set(rows.map((r) => r.editorId).filter(Boolean) as string[])];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    const nameById = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({ ...r, editorName: r.editorId ? nameById.get(r.editorId) ?? '' : '' }));
  }

  async remove(user: RequestUser, id: string) {
    const log = await this.prisma.conversationLog.findUnique({ where: { id }, select: { id: true, authorId: true } });
    if (!log) throw new NotFoundException('ไม่พบบันทึกบทสนทนา');
    if (log.authorId !== user.id && !this.isAdmin(user)) {
      throw new ForbiddenException('ลบได้เฉพาะบันทึกของตนเอง (หรือ Admin)');
    }
    await this.prisma.conversationLog.delete({ where: { id } });
    void this.audit.log(user.id, 'delete', 'conversation_log', id, {});
    return { ok: true };
  }

  async upload(file: UploadFile) {
    const url = await this.storage.save(file);
    return { url, name: file.originalname };
  }
}
