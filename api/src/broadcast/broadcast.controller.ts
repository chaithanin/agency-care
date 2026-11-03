import {
  BadRequestException,
  Body, Controller, Delete, Get, Param, Patch, Post, Query, ServiceUnavailableException, UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { CurrentUser } from '../common/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { BroadcastService } from './broadcast.service';
import { BroadcastAiService } from './broadcast-ai.service';
import { BroadcastBodyDto, BroadcastTemplateDto } from './broadcast.dto';

/** The form's fields as database columns: a cleared date ('') becomes null rather than an invalid date. */
function broadcastData(body: BroadcastBodyDto) {
  const d: Record<string, unknown> = { ...body };
  for (const k of ['scheduledAt', 'recurringUntil'] as const) if (d[k] === '') d[k] = null;
  return d;
}

@Controller('broadcasts')
@UseGuards(JwtAuthGuard)
@Roles('admin', 'closer') // ส่ง/จัดการ broadcast = เฉพาะ admin/closer (+ manager/super_admin); approve/reject มี override เพิ่ม super_admin
export class BroadcastController {
  constructor(
    private readonly db: PrismaService,
    private readonly broadcast: BroadcastService,
    private readonly ai: BroadcastAiService,
  ) {}

  // ─── Stats / Dashboard ────────────────────────────────────────
  @Get('stats')
  async stats() {
    const [total, draft, scheduled, sent, failed, all] = await Promise.all([
      this.db.broadcast.count(),
      this.db.broadcast.count({ where: { status: 'draft' } }),
      this.db.broadcast.count({ where: { status: { in: ['scheduled', 'approved'] } } }),
      this.db.broadcast.count({ where: { status: 'sent' } }),
      this.db.broadcast.count({ where: { status: 'failed' } }),
      this.db.broadcast.findMany({ select: { sentCount: true, readCount: true } }),
    ]);
    const totalSent = all.reduce((s, b) => s + b.sentCount, 0);
    const totalRead = all.reduce((s, b) => s + b.readCount, 0);
    const avgReadRate = totalSent > 0 ? Math.round((totalRead / totalSent) * 100) : 0;
    return { total, draft, scheduled, sent, failed, avgReadRate };
  }

  @Get('analytics')
  async analytics(@Query('days') days = '30') {
    const since = new Date();
    since.setDate(since.getDate() - Number(days));
    const broadcasts = await this.db.broadcast.findMany({
      where: { status: 'sent', sentAt: { gte: since } },
      select: { sentCount: true, deliveredCount: true, readCount: true, clickCount: true, failedCount: true, sentAt: true },
      orderBy: { sentAt: 'asc' },
    });
    const totalSent = broadcasts.reduce((s, b) => s + b.sentCount, 0);
    const totalRead = broadcasts.reduce((s, b) => s + b.readCount, 0);
    const totalClick = broadcasts.reduce((s, b) => s + b.clickCount, 0);
    return {
      totalSent,
      totalRead,
      totalClick,
      openRate: totalSent > 0 ? Math.round((totalRead / totalSent) * 100) : 0,
      clickRate: totalSent > 0 ? Math.round((totalClick / totalSent) * 100) : 0,
      series: broadcasts.map((b) => ({
        date: b.sentAt?.toISOString().slice(0, 10),
        sent: b.sentCount, read: b.readCount,
      })),
    };
  }

  // ─── Templates ────────────────────────────────────────────────
  @Get('templates')
  templates() {
    return this.db.broadcastTemplate.findMany({
      where: { isActive: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  @Post('templates')
  createTemplate(@Body() body: BroadcastTemplateDto, @CurrentUser('id') userId: string) {
    return this.db.broadcastTemplate.create({
      data: { ...(body as any), createdById: userId },
    });
  }

  @Patch('templates/:id')
  updateTemplate(@Param('id') id: string, @Body() body: BroadcastTemplateDto) {
    return this.db.broadcastTemplate.update({ where: { id }, data: body as any });
  }

  @Delete('templates/:id')
  deleteTemplate(@Param('id') id: string) {
    return this.db.broadcastTemplate.update({ where: { id }, data: { isActive: false } });
  }

  /**
   * Draft a broadcast with AI (owner, 2026-10-30) — replaces `POST /analytics/ai-chat`, a route
   * that has never existed. See BroadcastAiService for why this is not `/assistant/ask`.
   *
   * It only drafts. Nothing is created, saved or sent: the text goes back to the form for a person
   * to edit, and the existing approve/send path is untouched.
   *
   * 503 rather than an empty 200 when AI is off or the call failed, so the page can tell "there is
   * no draft" from "here is an empty draft" — the button's old message claimed a passing outage
   * for a permanent failure, and that is the mistake not to repeat.
   */
  @Post('ai-draft')
  async aiDraft(@Body() body: { title?: string; type?: string; audience?: string; notes?: string }) {
    const title = body?.title?.trim();
    if (!title) throw new BadRequestException('Enter a title first, then draft with AI.');
    const content = await this.ai.draft({ title, type: body?.type, audience: body?.audience, notes: body?.notes });
    if (!content) {
      throw new ServiceUnavailableException(
        this.ai.isEnabled()
          ? 'The assistant could not write a draft just now. Try again, or write it yourself.'
          : 'AI drafting is not configured on this server. Write the content yourself.',
      );
    }
    return { content };
  }

  // ─── CRUD ─────────────────────────────────────────────────────
  @Get()
  list(
    @Query('status') status?: string,
    @Query('type') type?: string,
    @Query('q') q?: string,
    @Query('page') page = '1',
  ) {
    const where: any = {};
    if (status) where.status = status;
    if (type) where.type = type;
    if (q) where.title = { contains: q, mode: 'insensitive' };
    const skip = (Number(page) - 1) * 20;
    return this.db.broadcast.findMany({
      where,
      include: {
        createdBy: { select: { id: true, name: true } },
        approvedBy: { select: { id: true, name: true } },
        _count: { select: { recipients: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
      skip,
    });
  }

  @Get(':id')
  getOne(@Param('id') id: string) {
    return this.db.broadcast.findUniqueOrThrow({
      where: { id },
      include: {
        createdBy: { select: { id: true, name: true } },
        approvedBy: { select: { id: true, name: true } },
        recipients: {
          include: { employee: { select: { id: true, name: true, code: true } } },
          orderBy: { sentAt: 'desc' },
          take: 50,
        },
        logs: { include: { user: { select: { name: true } } }, orderBy: { createdAt: 'desc' } },
      },
    });
  }

  @Post()
  async create(@Body() body: BroadcastBodyDto, @CurrentUser('id') userId: string) {
    const broadcast = await this.db.broadcast.create({
      data: { ...(broadcastData(body) as any), createdById: userId, status: 'draft' },
    });
    await this.db.broadcastLog.create({
      data: { broadcastId: broadcast.id, action: 'created', userId, detail: broadcast.title },
    });
    return broadcast;
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: BroadcastBodyDto, @CurrentUser('id') userId: string) {
    const broadcast = await this.db.broadcast.update({ where: { id }, data: broadcastData(body) as any });
    await this.db.broadcastLog.create({
      data: { broadcastId: id, action: 'edited', userId },
    });
    return broadcast;
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @CurrentUser('id') userId: string) {
    await this.db.broadcastLog.create({ data: { broadcastId: id, action: 'deleted', userId } });
    return this.db.broadcast.delete({ where: { id } });
  }

  // ─── Actions ──────────────────────────────────────────────────
  @Post(':id/approve')
  @Roles('admin', 'super_admin', 'closer')
  async approve(@Param('id') id: string, @CurrentUser('id') userId: string) {
    const b = await this.db.broadcast.update({
      where: { id },
      data: { status: 'approved', approvedById: userId, approvedAt: new Date() },
    });
    await this.db.broadcastLog.create({ data: { broadcastId: id, action: 'approved', userId } });
    return b;
  }

  @Post(':id/reject')
  @Roles('admin', 'super_admin', 'closer')
  async reject(@Param('id') id: string, @Body('reason') reason: string, @CurrentUser('id') userId: string) {
    // The reason is the whole point: this sends the announcement back to its author, and "no" with
    // nothing attached leaves them at a blank page. The screen requires it too (BroadcastPage),
    // but a UI-only rule is one deploy away from not being a rule — and until today this route had
    // no caller at all, so nothing breaks by asking.
    if (!reason || !reason.trim()) {
      throw new BadRequestException('A reason is required so the author knows what to change.');
    }
    const b = await this.db.broadcast.update({
      where: { id },
      data: { status: 'draft', rejectedReason: reason },
    });
    await this.db.broadcastLog.create({ data: { broadcastId: id, action: 'rejected', userId, detail: reason } });
    return b;
  }

  @Post(':id/cancel')
  async cancel(@Param('id') id: string, @CurrentUser('id') userId: string) {
    const b = await this.db.broadcast.update({ where: { id }, data: { status: 'cancelled' } });
    await this.db.broadcastLog.create({ data: { broadcastId: id, action: 'cancelled', userId } });
    return b;
  }

  @Post(':id/send')
  async send(@Param('id') id: string, @CurrentUser('id') userId: string) {
    const broadcast = await this.db.broadcast.findUniqueOrThrow({ where: { id } });
    if (!['draft', 'approved', 'scheduled', 'failed'].includes(broadcast.status)) {
      throw new BadRequestException(`Cannot send: current status is "${broadcast.status}"`);
    }
    // manual send → one-time semantics (ปิดเป็น sent) แม้ต้นฉบับจะเป็น recurring
    return this.broadcast.sendBroadcast(id, userId, { keepActive: false });
  }
}
