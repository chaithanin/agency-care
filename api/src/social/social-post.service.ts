import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { Platform, MediaItem } from './providers/social-provider.interface';
import { validateForPlatform } from './providers/capabilities';

interface TargetSel { accountId: string; adaptedBody?: string }
interface CreatePostInput {
  body?: string; media?: MediaItem[]; context?: Record<string, unknown>;
  targets?: TargetSel[]; scheduledAt?: string | null; timezone?: string; idempotencyKey?: string;
}

@Injectable()
export class SocialPostService {
  private readonly logger = new Logger(SocialPostService.name);
  constructor(private prisma: PrismaService, private audit: AuditService, private realtime: RealtimeGateway) {}

  /** Derive the post-level status from its targets (the source of truth for partial success). */
  static deriveStatus(targets: { status: string }[]): string {
    if (!targets.length) return 'draft';
    const s = targets.map((t) => t.status);
    if (s.every((x) => x === 'cancelled')) return 'cancelled';
    if (s.some((x) => ['pending', 'processing', 'retrying'].includes(x))) return 'processing';
    const ok = s.filter((x) => x === 'success').length;
    const fail = s.filter((x) => x === 'failed').length;
    if (ok && fail) return 'partially_published';
    if (ok && !fail) return 'published';
    return 'failed';
  }

  private async syncStatus(postId: string) {
    const targets = await this.prisma.socialPostTarget.findMany({ where: { postId }, select: { status: true } });
    const status = SocialPostService.deriveStatus(targets);
    await this.prisma.socialPost.update({ where: { id: postId }, data: { status } }).catch(() => {});
    return status;
  }

  /**
   * A Social Center post (mode 'guided', 2026-11-27) is published by a person, never by this module:
   * every write route here refuses one, so it can never get targets or reach 'processing'.
   */
  private async assertApiPost(id: string) {
    const p = await this.prisma.socialPost.findUnique({ where: { id }, select: { mode: true } });
    if (p?.mode === 'guided') throw new BadRequestException('This post belongs to the Social Center and is published there.');
  }

  async create(input: CreatePostInput, userId?: string) {
    if (input.idempotencyKey) {
      const dup = await this.prisma.socialPost.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: { id: true } });
      if (dup) return this.get(dup.id); // idempotent create
    }
    const accounts = await this.resolveAccounts(input.targets ?? []);
    const post = await this.prisma.socialPost.create({
      data: {
        body: input.body ?? '', media: (input.media ?? []) as any, context: (input.context ?? {}) as any,
        createdById: userId ?? null, status: 'draft',
        scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
        timezone: input.timezone ?? 'Asia/Bangkok', idempotencyKey: input.idempotencyKey ?? null,
      }, select: { id: true },
    });
    await this.writeTargets(post.id, input.targets ?? [], accounts);
    this.audit.log(userId, 'create', 'social_post', post.id, { targets: (input.targets ?? []).length }).catch?.(() => {});
    this.realtime.emitChange('social', { id: post.id });
    return this.get(post.id);
  }

  private async resolveAccounts(targets: TargetSel[]) {
    const ids = [...new Set(targets.map((t) => t.accountId))];
    // connection_type 'oauth' only: a Social Center manual account must never become an API target the
    // 30-second worker would try to publish (owner, 2026-11-27)
    const accounts = await this.prisma.socialAccount.findMany({ where: { id: { in: ids }, connectionType: 'oauth' }, select: { id: true, platform: true, status: true } });
    return new Map(accounts.map((a) => [a.id, a]));
  }

  private async writeTargets(postId: string, targets: TargetSel[], accounts: Map<string, { id: string; platform: string; status: string }>) {
    await this.prisma.socialPostTarget.deleteMany({ where: { postId } });
    for (const t of targets) {
      const acc = accounts.get(t.accountId);
      if (!acc) continue;
      await this.prisma.socialPostTarget.create({
        data: { postId, accountId: acc.id, platform: acc.platform, status: 'pending', adaptedBody: t.adaptedBody ?? null },
      });
    }
  }

  async update(id: string, input: CreatePostInput, userId?: string) {
    await this.assertApiPost(id);
    const post = await this.prisma.socialPost.findUnique({ where: { id }, select: { status: true } });
    if (!post) throw new NotFoundException('Post not found.');
    if (['processing', 'published', 'partially_published'].includes(post.status)) {
      throw new BadRequestException('This post is already being/has been published and cannot be edited.');
    }
    await this.prisma.socialPost.update({
      where: { id },
      data: {
        ...(input.body != null ? { body: input.body } : {}),
        ...(input.media ? { media: input.media as any } : {}),
        ...(input.context ? { context: input.context as any } : {}),
        ...(input.scheduledAt !== undefined ? { scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null } : {}),
        ...(input.timezone ? { timezone: input.timezone } : {}),
      },
    });
    if (input.targets) {
      const accounts = await this.resolveAccounts(input.targets);
      await this.writeTargets(id, input.targets, accounts);
    }
    // History (owner, 2026-12-01): which parts were edited. The caption and media are the post
    // itself - named, not copied.
    {
      const changes = [
        ...(input.body != null ? ['body'] : []), ...(input.media ? ['media'] : []), ...(input.context ? ['context'] : []),
        ...(input.scheduledAt !== undefined ? ['scheduledAt'] : []), ...(input.timezone ? ['timezone'] : []),
        ...(input.targets ? ['targets'] : []),
      ];
      this.audit.log(userId, 'update', 'social_post', id, {
        changes, ...(input.scheduledAt !== undefined ? { after: { scheduledAt: input.scheduledAt ?? null } } : {}),
      }).catch?.(() => {});
    }
    this.realtime.emitChange('social', { id });
    return this.get(id);
  }

  async get(id: string) {
    const post = await this.prisma.socialPost.findUnique({
      where: { id },
      include: {
        targets: {
          include: { account: { select: { platform: true, accountName: true, username: true, profileImageUrl: true, status: true } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!post) throw new NotFoundException('Post not found.');
    return post;
  }

  async list(filter: { platform?: string; status?: string; accountId?: string; q?: string; createdById?: string; limit?: number }) {
    const where: any = { mode: 'api' }; // Social Center (guided) posts are listed in the Social Center, not here
    if (filter.status) where.status = filter.status;
    if (filter.createdById) where.createdById = filter.createdById;
    if (filter.q) where.body = { contains: filter.q, mode: 'insensitive' };
    if (filter.platform || filter.accountId) {
      where.targets = { some: { ...(filter.platform ? { platform: filter.platform } : {}), ...(filter.accountId ? { accountId: filter.accountId } : {}) } };
    }
    const rows = await this.prisma.socialPost.findMany({
      where, orderBy: { createdAt: 'desc' }, take: Math.min(filter.limit ?? 50, 200),
      include: { targets: { select: { platform: true, status: true } } },
    });
    return rows;
  }

  /** Enqueue: only ACTIVE accounts publish; inactive ones are skipped (marked failed) so the rest proceed.
   * (Change request item 26 — per-target validation; partial success preserved.) */
  async publish(id: string, userId?: string) {
    await this.assertApiPost(id);
    const post = await this.get(id);
    if (['processing'].includes(post.status)) return post; // idempotent — already running
    if (!post.targets.length) throw new BadRequestException('Select at least one account to publish to.');

    const active = post.targets.filter((t) => (t as any).account?.status === 'active');
    const inactive = post.targets.filter((t) => (t as any).account?.status !== 'active');
    if (!active.length) throw new BadRequestException('None of the selected accounts are active. Reconnect them in Settings → Integrations → Social Media.');

    // Capability validation for the accounts we will actually publish to.
    for (const t of active) {
      validateForPlatform(t.platform as Platform, t.adaptedBody ?? post.body, (post.media as any as MediaItem[]) ?? []);
    }
    const now = new Date();
    // Inactive targets fail fast with a clear, actionable reason — the others still go out.
    if (inactive.length) {
      await this.prisma.socialPostTarget.updateMany({
        where: { id: { in: inactive.map((t) => t.id) } },
        data: { status: 'failed', errorCode: 'REAUTH_REQUIRED', errorMessage: 'Account needs reconnection (Settings → Integrations → Social Media).' },
      });
    }
    await this.prisma.socialPostTarget.updateMany({
      where: { id: { in: active.map((t) => t.id) } },
      data: { status: 'pending', nextAttemptAt: now, errorCode: null, errorMessage: null },
    });
    await this.prisma.socialPost.update({ where: { id }, data: { status: 'processing', scheduledAt: null } });
    this.audit.log(userId, 'update', 'social_post', id, { action: 'publish', targets: active.length, skipped: inactive.length }).catch?.(() => {});
    this.realtime.emitChange('social', { id });
    return this.get(id);
  }

  async schedule(id: string, at: string, timezone: string | undefined, userId?: string) {
    await this.assertApiPost(id);
    const when = new Date(at);
    if (isNaN(when.getTime()) || when.getTime() < Date.now() - 60000) throw new BadRequestException('Schedule time must be in the future.');
    const post = await this.get(id);
    if (!post.targets.length) throw new BadRequestException('Select at least one account.');
    for (const t of post.targets) validateForPlatform(t.platform as Platform, t.adaptedBody ?? post.body, (post.media as any) ?? []);
    await this.prisma.socialPost.update({ where: { id }, data: { status: 'scheduled', scheduledAt: when, timezone: timezone ?? post.timezone } });
    this.audit.log(userId, 'update', 'social_post', id, { action: 'schedule', at }).catch?.(() => {});
    this.realtime.emitChange('social', { id });
    return this.get(id);
  }

  async cancel(id: string, userId?: string) {
    await this.assertApiPost(id);
    await this.prisma.socialPostTarget.updateMany({ where: { postId: id, status: { in: ['pending', 'retrying'] } }, data: { status: 'cancelled' } });
    await this.prisma.socialPost.update({ where: { id }, data: { status: 'cancelled' } });
    this.audit.log(userId, 'update', 'social_post', id, { action: 'cancel' }).catch?.(() => {});
    this.realtime.emitChange('social', { id });
    return this.get(id);
  }

  /** Retry only the failed targets — partial-success recovery without re-posting the successes. */
  async retryFailed(id: string, userId?: string) {
    await this.assertApiPost(id);
    const n = await this.prisma.socialPostTarget.updateMany({
      where: { postId: id, status: 'failed' },
      data: { status: 'pending', nextAttemptAt: new Date(), errorCode: null, errorMessage: null },
    });
    if (n.count === 0) throw new BadRequestException('No failed targets to retry.');
    await this.prisma.socialPost.update({ where: { id }, data: { status: 'processing' } });
    this.audit.log(userId, 'update', 'social_post', id, { action: 'retry_failed', count: n.count }).catch?.(() => {});
    this.realtime.emitChange('social', { id });
    return this.get(id);
  }

  async remove(id: string, userId?: string) {
    await this.assertApiPost(id);
    await this.prisma.socialPost.delete({ where: { id } }).catch(() => { throw new NotFoundException('Post not found.'); });
    this.audit.log(userId, 'delete', 'social_post', id).catch?.(() => {});
    this.realtime.emitChange('social', { id });
    return { ok: true };
  }

  // called by the worker after each target update
  async recomputeStatus(postId: string) { return this.syncStatus(postId); }
}
