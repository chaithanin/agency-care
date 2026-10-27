import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StorageService, UploadFile } from '../storage/storage.service';
import { RequestUser } from '../common/current-user.decorator';
import { geminiModel } from '../common/gemini-model';
import { generate } from '../assistant/gemini-call';

interface LogDto {
  visitPlanId?: string;
  agencyId?: string;
  customerLeadId?: string;
  topic?: string;
  details?: string;
  customerNeeds?: string;
  painPoint?: string;
  competitor?: string;
  interestLevel?: string;
  result?: string;
  nextAction?: string;
  nextVisitDate?: string;
  attachments?: { url: string; name?: string }[];
}

const SNAP_FIELDS = ['topic', 'details', 'customerNeeds', 'painPoint', 'competitor', 'interestLevel', 'result', 'nextAction', 'nextVisitDate', 'attachments'] as const;

@Injectable()
export class ConversationLogService {
  private readonly logger = new Logger(ConversationLogService.name);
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
      throw new BadRequestException('At least one of visitPlanId, agencyId or customerLeadId is required');
    }
    const data: any = {
      visitPlanId: dto.visitPlanId ?? null,
      agencyId: dto.agencyId ?? null,
      customerLeadId: dto.customerLeadId ?? null,
      authorId: user.id,
      topic: dto.topic ?? null,
      details: dto.details ?? null,
      customerNeeds: dto.customerNeeds ?? null,
      painPoint: dto.painPoint ?? null,
      competitor: dto.competitor ?? null,
      interestLevel: dto.interestLevel ?? null,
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
    if (!log) throw new NotFoundException('Conversation log not found');
    // Permission: author (own) or admin/super_admin (edit all). Manager = view only.
    if (log.authorId !== user.id && !this.isAdmin(user)) {
      throw new ForbiddenException('You can only edit your own logs (or Admin)');
    }
    const patch: any = {};
    for (const f of ['topic', 'details', 'customerNeeds', 'painPoint', 'competitor', 'interestLevel', 'result', 'nextAction'] as const) {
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
    if (!log) throw new NotFoundException('Conversation log not found');
    if (log.authorId !== user.id && !this.isAdmin(user)) {
      throw new ForbiddenException('You can only delete your own logs (or Admin)');
    }
    await this.prisma.conversationLog.delete({ where: { id } });
    void this.audit.log(user.id, 'delete', 'conversation_log', id, {});
    return { ok: true };
  }

  async upload(file: UploadFile) {
    const url = await this.storage.save(file);
    return { url, name: file.originalname };
  }

  /**
   * AI Summary — ย่อบทสนทนาที่จดไว้ให้สั้น + ดึง next action
   * ใช้ Gemini (GEMINI_API_KEY / Vertex). ถ้ายังไม่ได้ตั้งคีย์ → คืนสรุปแบบตัดข้อความให้ใช้ไปก่อน
   */
  async aiSummary(input: { topic?: string; details?: string; customerNeeds?: string; painPoint?: string; competitor?: string }) {
    const source = [
      input.topic && `Topic: ${input.topic}`,
      input.details && `Discussion: ${input.details}`,
      input.customerNeeds && `Customer needs: ${input.customerNeeds}`,
      input.painPoint && `Pain point: ${input.painPoint}`,
      input.competitor && `Competitor: ${input.competitor}`,
    ].filter(Boolean).join('\n');
    if (!source.trim()) throw new BadRequestException('Conversation content is required before it can be summarized');

    const apiKey = process.env.GEMINI_API_KEY;
    const relayUrl = process.env.GEMINI_RELAY_URL;
    // A relay counts as configured on its own — it holds the key, this service need not.
    if (!apiKey && !relayUrl) {
      // graceful fallback — ตัดข้อความให้สั้น ไม่ทำให้ปุ่มพัง
      const flat = source.replace(/\s+/g, ' ').trim();
      return {
        summary: flat.length > 240 ? `${flat.slice(0, 240)}…` : flat,
        aiEnabled: false,
        note: 'AI summary is not configured — set GEMINI_API_KEY to enable. Showing a trimmed summary instead.',
      };
    }

    try {
      // Through the relay where one is configured: this service runs in Hong Kong, which the
      // Gemini API does not accept, so this call had never once succeeded.
      const model = geminiModel();
      const started = Date.now();
      const summary = await generate({
        relayUrl,
        apiKey,
        model,
        prompt:
          'Summarise this sales conversation with a real-estate agency in 2-3 short English sentences. '
          + 'State what was discussed, what the agency wants, and the recommended next action.\n\n' + source,
      });
      if (!summary) throw new Error('empty response');
      // Logged on SUCCESS as well as failure. Logging only failures is how a feature that never
      // worked looked exactly like a feature nobody used, for thirty days.
      this.logger.log(`conversation summary ok with ${model} in ${Date.now() - started}ms, ${summary.length} chars`);
      return { summary, aiEnabled: true };
    } catch (e) {
      this.logger.warn(`AI summary failed with ${geminiModel()}: ${(e as Error).message}`);
      const flat = source.replace(/\s+/g, ' ').trim();
      return {
        summary: flat.length > 240 ? `${flat.slice(0, 240)}…` : flat,
        aiEnabled: false,
        note: `AI summary failed (${(e as Error).message}). Showing a trimmed summary instead.`,
      };
    }
  }
}
