import {
  BadRequestException,
  Body, ConflictException, Controller, Delete, Get, Optional, Param, Patch, Post, Query, ServiceUnavailableException, UseGuards,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { auditChanges, auditQuietly, readBefore } from '../audit/audit-changes';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { BroadcastService, SENDABLE } from './broadcast.service';
import { nextRound } from './broadcast-schedule.rules';
import { BroadcastAiService } from './broadcast-ai.service';
import { BroadcastBodyDto, BroadcastTemplateDto } from './broadcast.dto';

/** The form's fields as database columns: a cleared date or picture ('') becomes null. */
function broadcastData(body: BroadcastBodyDto) {
  const d: Record<string, unknown> = { ...body };
  for (const k of ['scheduledAt', 'recurringUntil', 'imageUrl'] as const) if (d[k] === '') d[k] = null;
  return d;
}

/**
 * Waiting for somebody or for its time, or it could not be sent. Saving an edit takes it back to
 * draft: what was approved or scheduled is no longer what it says, and a failed one starts again.
 */
const BACK_TO_DRAFT = ['pending_approval', 'approved', 'scheduled', 'failed'];
/** On its way or gone: an edit would change what the record says people received. */
const GONE = ['sending', 'sent'];
const NOT_SENT = ['draft', ...BACK_TO_DRAFT];

const definedOnly = (o: object) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/**
 * The fields an edit's History line compares (owner, 2026-12-01). The message body is recorded by
 * length; the recipient lists and filters only as "changed" (they are lists of people, not a line
 * of history).
 */
export const BROADCAST_AUDIT_FIELDS = [
  'title', 'type', 'priority', 'content', 'imageUrl', 'buttons', 'recipientType', 'recipientIds', 'recipientFilter',
  'audienceType', 'audienceFilter', 'includeUnclassified', 'scheduleType', 'scheduledAt', 'recurringFreq',
  'recurringDay', 'recurringTime', 'recurringUntil', 'approvalRequired',
] as const;
const BROADCAST_LENGTH_ONLY = ['content', 'recipientIds', 'recipientFilter', 'audienceFilter'];

@Controller('broadcasts')
@UseGuards(JwtAuthGuard)
@Roles('admin', 'closer') // ส่ง/จัดการ broadcast = เฉพาะ admin/closer (+ manager/super_admin); approve/reject มี override เพิ่ม super_admin
export class BroadcastController {
  constructor(
    private readonly db: PrismaService,
    private readonly broadcast: BroadcastService,
    private readonly ai: BroadcastAiService,
    // Optional so the specs that build this controller by hand keep working.
    @Optional() private readonly audit?: AuditService,
  ) {}

  /** One History row per staff action on a broadcast; never fails or slows the action. */
  private audited(userId: string | undefined, action: 'create' | 'update' | 'delete' | 'approve', id: string, meta: Record<string, unknown>) {
    auditQuietly(() => this.audit?.log(userId, action, 'broadcast', id, meta));
  }

  // ─── Stats / Dashboard ────────────────────────────────────────
  @Get('stats')
  async stats() {
    const [total, draft, scheduled, sent, failed] = await Promise.all([
      this.db.broadcast.count(),
      this.db.broadcast.count({ where: { status: 'draft' } }),
      this.db.broadcast.count({ where: { status: { in: ['scheduled', 'approved'] } } }),
      this.db.broadcast.count({ where: { status: 'sent' } }),
      this.db.broadcast.count({ where: { status: 'failed' } }),
    ]);
    return { total, draft, scheduled, sent, failed };
  }

  /**
   * What was sent. No read, open or click rates (2026-12-07): LINE does not report them for a
   * multicast and nothing ever wrote them, so the page told managers that 0% of people read anything.
   */
  @Get('analytics')
  async analytics(@Query('days') days = '30') {
    const since = new Date();
    since.setDate(since.getDate() - Number(days));
    const broadcasts = await this.db.broadcast.findMany({
      where: { status: 'sent', sentAt: { gte: since } },
      select: { sentCount: true, failedCount: true, sentAt: true },
      orderBy: { sentAt: 'asc' },
    });
    return {
      totalSent: broadcasts.reduce((s, b) => s + b.sentCount, 0),
      totalFailed: broadcasts.reduce((s, b) => s + b.failedCount, 0),
      series: broadcasts.map((b) => ({ date: b.sentAt?.toISOString().slice(0, 10), sent: b.sentCount })),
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
  async createTemplate(@Body() body: BroadcastTemplateDto, @CurrentUser('id') userId: string) {
    const tpl = await this.db.broadcastTemplate.create({
      data: { ...(body as any), createdById: userId },
    });
    auditQuietly(() => this.audit?.log(userId, 'create', 'broadcast_template', tpl.id, { name: tpl.name, type: tpl.type }));
    return tpl;
  }

  @Patch('templates/:id')
  async updateTemplate(@Param('id') id: string, @Body() body: BroadcastTemplateDto, @CurrentUser('id') userId?: string) {
    const before = await readBefore(() => this.db.broadcastTemplate.findUnique({ where: { id } }));
    const tpl = await this.db.broadcastTemplate.update({ where: { id }, data: body as any });
    const diff = auditChanges(before as Record<string, unknown> | null, body as Record<string, unknown>, {
      keys: ['name', 'type', 'content', 'buttons', 'isActive'], lengthOnly: ['content'],
    });
    if (diff.changes.length) {
      auditQuietly(() => this.audit?.log(userId, 'update', 'broadcast_template', id, { name: tpl.name, ...diff }));
    }
    return tpl;
  }

  @Delete('templates/:id')
  async deleteTemplate(@Param('id') id: string, @CurrentUser('id') userId?: string) {
    const tpl = await this.db.broadcastTemplate.update({ where: { id }, data: { isActive: false } });
    auditQuietly(() => this.audit?.log(userId, 'delete', 'broadcast_template', id, { name: tpl.name, soft: true }));
    return tpl;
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
  async create(@Body() body: BroadcastBodyDto, @CurrentUser('id') userId: string, @CurrentUser() user?: RequestUser) {
    if (user) this.broadcast.assertAudience(user, body);
    const broadcast = await this.db.broadcast.create({
      data: { ...(broadcastData(body) as any), createdById: userId, status: 'draft' },
    });
    await this.db.broadcastLog.create({
      data: { broadcastId: broadcast.id, action: 'created', userId, detail: broadcast.title },
    });
    this.audited(userId, 'create', broadcast.id, { title: broadcast.title, type: broadcast.type, audienceType: broadcast.audienceType ?? null });
    return broadcast;
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: BroadcastBodyDto, @CurrentUser('id') userId: string, @CurrentUser() user?: RequestUser) {
    const before = await readBefore(() => this.db.broadcast.findUnique({ where: { id } }));
    if (before && GONE.includes(before.status)) throw new BadRequestException(`This announcement is "${before.status}" and can no longer be changed. Make a new one.`);
    // what it will be after this edit: a body that changes only the audience is judged with the rest
    if (user) this.broadcast.assertAudience(user, { ...(before as object | null), ...definedOnly(body) });
    const data = broadcastData(body);
    if (before && BACK_TO_DRAFT.includes(before.status)) Object.assign(data, { status: 'draft', approvedById: null, approvedAt: null });
    // only as it was read: the scheduler may have sent it since, and a draft again would go out twice
    const broadcast = await this.db.broadcast.update({ where: { id, ...(before ? { status: before.status } : {}) }, data: data as any })
      .catch((e) => { throw before && e?.code === 'P2025' ? new ConflictException('This announcement changed a moment ago. Reload the page and try again.') : e; });
    await this.db.broadcastLog.create({
      data: { broadcastId: id, action: 'edited', userId },
    });
    const diff = auditChanges(before as Record<string, unknown> | null, data, { keys: BROADCAST_AUDIT_FIELDS, lengthOnly: BROADCAST_LENGTH_ONLY });
    if (diff.changes.length) this.audited(userId, 'update', id, { title: broadcast.title, ...diff });
    return broadcast;
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @CurrentUser('id') userId: string) {
    await this.db.broadcastLog.create({ data: { broadcastId: id, action: 'deleted', userId } });
    const gone = await this.db.broadcast.delete({ where: { id } });
    // The broadcast's own log goes with it; this row is what remains of who deleted what.
    this.audited(userId, 'delete', id, { title: gone.title, status: gone.status, sentCount: gone.sentCount });
    return gone;
  }

  // ─── Actions ──────────────────────────────────────────────────
  /**
   * Move an announcement on, only from a status that allows it, with its log line. The page may be
   * old: rejecting or approving one that has been sent meanwhile would let it be sent again.
   */
  private move(id: string, what: string, from: string[], data: Prisma.BroadcastUncheckedUpdateManyInput, log: { action: string; userId: string; detail?: string }) {
    return this.db.$transaction(async (tx) => {
      const { count } = await tx.broadcast.updateMany({ where: { id, status: { in: from } }, data });
      const b = await tx.broadcast.findUniqueOrThrow({ where: { id } });
      if (!count) throw new BadRequestException(`${what}: this announcement is "${b.status}"`);
      await tx.broadcastLog.create({ data: { broadcastId: id, ...log } });
      return b;
    });
  }

  /**
   * Hand a saved announcement on: to an approver when it asks for one, else to the scheduler
   * (2026-12-07). Nothing did this before: "Submit for Approval" only saved a draft, so there was
   * never anything to approve, and a scheduled or recurring announcement stayed a draft past its time.
   *
   * It goes out later in the name of whoever submits it, so they must be allowed to send it themselves.
   */
  @Post(':id/submit')
  async submit(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    const b = await this.db.broadcast.findUniqueOrThrow({ where: { id } });
    this.broadcast.assertReady(user, b);
    if (b.scheduleType === 'scheduled' && (!b.scheduledAt || b.scheduledAt <= new Date())) {
      throw new BadRequestException('Choose a date and time that is still to come.');
    }
    if (b.scheduleType === 'recurring') {
      if (!b.recurringFreq || !b.recurringTime) throw new BadRequestException('Choose how often it repeats, and at what time.');
      if (!nextRound(b, new Date())) throw new BadRequestException('It would never go out: no round is left before its end date. Choose a later "Until".');
    }
    if (!b.approvalRequired && b.scheduleType !== 'scheduled' && b.scheduleType !== 'recurring') {
      throw new BadRequestException('This announcement needs no approval and has no schedule. Send it from the list.');
    }
    const status = b.approvalRequired ? 'pending_approval' : 'scheduled';
    const updated = await this.move(id, 'Only a draft can be submitted', ['draft'], { status, rejectedReason: null },
      { action: status === 'scheduled' ? 'scheduled' : 'submitted', userId: user.id });
    this.audited(user.id, 'update', id, { title: b.title, changes: ['status'], before: { status: b.status }, after: { status } });
    return updated;
  }

  @Post(':id/approve')
  @Roles('admin', 'super_admin', 'closer')
  async approve(@Param('id') id: string, @CurrentUser('id') userId: string) {
    const b = await this.move(id, 'Nothing to approve', ['pending_approval'],
      { status: 'approved', approvedById: userId, approvedAt: new Date() }, { action: 'approved', userId });
    this.audited(userId, 'approve', id, { title: b.title });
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
    const b = await this.move(id, 'Nothing to reject', ['pending_approval'],
      { status: 'draft', rejectedReason: reason }, { action: 'rejected', userId, detail: reason });
    this.audited(userId, 'update', id, { title: b.title, changes: ['status'], after: { status: 'draft' }, note: 'rejected', reason });
    return b;
  }

  @Post(':id/cancel')
  async cancel(@Param('id') id: string, @CurrentUser('id') userId: string) {
    const b = await this.move(id, 'Too late to cancel', NOT_SENT, { status: 'cancelled' }, { action: 'cancelled', userId });
    this.audited(userId, 'update', id, { title: b.title, changes: ['status'], after: { status: 'cancelled' } });
    return b;
  }

  @Post(':id/send')
  async send(@Param('id') id: string, @CurrentUser('id') userId: string) {
    const broadcast = await this.db.broadcast.findUniqueOrThrow({ where: { id } });
    if (!SENDABLE.includes(broadcast.status)) {
      throw new BadRequestException(`Cannot send: current status is "${broadcast.status}"`);
    }
    if (broadcast.approvalRequired && broadcast.status === 'draft') {
      throw new BadRequestException('This announcement asks for approval first. Open it and press Submit for Approval.');
    }
    // manual send → one-time semantics (ปิดเป็น sent) แม้ต้นฉบับจะเป็น recurring
    const result = await this.broadcast.sendBroadcast(id, userId, { keepActive: false });
    // Who pressed Send, and how far it went - the counts only, never the recipients.
    const r = result as { sentCount?: number; failedCount?: number } | null;
    this.audited(userId, 'update', id, {
      title: broadcast.title, note: 'sent now', sentCount: r?.sentCount ?? null, failedCount: r?.failedCount ?? null,
    });
    return result;
  }
}
