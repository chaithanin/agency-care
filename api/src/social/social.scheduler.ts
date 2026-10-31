import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ProviderFactory } from './providers/provider.factory';
import { SocialAccountService } from './social-account.service';
import { SocialPostService } from './social-post.service';
import { MediaItem, Platform, PublishInput, SocialError } from './providers/social-provider.interface';
import { CatchCron } from '../common/catch-cron';

// The publishing engine. Two in-process @Cron jobs (single-instance safe, matching how the rest of
// Agency Care runs background work — see docs/social-media audit §9):
//   1) publishWorker — sweeps social_post_targets (the outbox), publishes each independently with
//      retry/backoff, token-refresh, rate-limiting and idempotency. Partial success is natural:
//      one target failing never touches the others.
//   2) scheduleDispatcher — flips due SCHEDULED posts to PROCESSING so the worker picks them up.
//
// Kill-switch: SOCIAL_PUBLISHER_DISABLED=true stops both loops.

const BACKOFF_MIN = [1, 5, 15]; // minutes for attempt 1,2,3
const MAX_ATTEMPTS = BACKOFF_MIN.length;
const BATCH = 10;

@Injectable()
export class SocialScheduler {
  private readonly logger = new Logger(SocialScheduler.name);
  private workerRunning = false;
  // naive per-platform rate limiter: min ms between calls
  private lastCall: Record<Platform, number> = { facebook: 0, instagram: 0, tiktok: 0, x: 0 };
  private readonly minGapMs: Record<Platform, number> = { facebook: 250, instagram: 400, tiktok: 500, x: 300 };

  constructor(
    private prisma: PrismaService,
    private providers: ProviderFactory,
    private accounts: SocialAccountService,
    private posts: SocialPostService,
    private realtime: RealtimeGateway,
  ) {}

  private disabled(): boolean { return String(process.env.SOCIAL_PUBLISHER_DISABLED ?? 'false').toLowerCase() === 'true'; }

  @Cron(CronExpression.EVERY_30_SECONDS)
  @CatchCron({ everySeconds: 30 })
  async publishWorker() {
    if (this.disabled() || this.workerRunning) return;
    this.workerRunning = true;
    try {
      const now = new Date();
      // Claim a small batch: due targets whose post is actively processing.
      const due = await this.prisma.socialPostTarget.findMany({
        where: {
          status: { in: ['pending', 'retrying'] },
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
          post: { status: 'processing' },
        },
        take: BATCH, orderBy: { nextAttemptAt: 'asc' },
      });
      for (const t of due) {
        // claim (single instance → no race, but flip prevents double-send if a run overlaps)
        const claimed = await this.prisma.socialPostTarget.updateMany({
          where: { id: t.id, status: { in: ['pending', 'retrying'] } }, data: { status: 'processing' },
        });
        if (claimed.count === 0) continue;
        await this.processTarget(t.id).catch((e) => this.logger.error(`target ${t.id}: ${e?.message ?? e}`));
      }
    } finally {
      this.workerRunning = false;
    }
  }

  private async throttle(platform: Platform) {
    const gap = this.minGapMs[platform];
    const wait = this.lastCall[platform] + gap - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.lastCall[platform] = Date.now();
  }

  private async processTarget(targetId: string) {
    const t = await this.prisma.socialPostTarget.findUnique({ where: { id: targetId }, include: { post: true } });
    if (!t || !t.post) return;

    // Idempotency: already published → mark success, never re-post.
    if (t.remotePostId) { await this.finishSuccess(t.id, t.postId, t.remotePostId, t.remoteUrl ?? undefined); return; }

    const built = await this.accounts.buildAuth(t.accountId);
    if (!built) { await this.fail(t.id, t.postId, 'AUTH_ERROR', 'Account is disconnected — reconnect it.', false, t.attempts); return; }
    const platform = built.platform;
    const provider = this.providers.get(platform);
    const body = t.adaptedBody ?? t.post.body;
    const media = ((t.post.media as any) ?? []) as MediaItem[];

    await this.throttle(platform);
    const input: PublishInput = { body, media, auth: built.auth, idempotencyKey: `${t.postId}:${t.accountId}` };
    try {
      const res = await provider.publishPost(input);
      await this.finishSuccess(t.id, t.postId, res.remotePostId, res.remoteUrl);
    } catch (e) {
      const err = e instanceof SocialError ? e : new SocialError('UNKNOWN_ERROR', (e as Error)?.message ?? 'Unknown error', false);
      // On token expiry, try one refresh then leave it to retry.
      let refreshed = false;
      if (err.code === 'TOKEN_EXPIRED' && built.auth.refreshToken) {
        try {
          const r = await provider.refreshToken(built.auth);
          if (r.accessToken) { await this.accounts.persistRefreshed(t.accountId, r.accessToken, r.refreshToken, r.tokenExpiresAt); refreshed = true; }
        } catch { /* fall through to retry/fail */ }
      }
      // Flag the account so Settings shows "Reauthorization Required" and /social blocks it.
      if (err.code === 'AUTH_ERROR' || err.code === 'PERMISSION_DENIED' || (err.code === 'TOKEN_EXPIRED' && !refreshed)) {
        await this.accounts.markStatus(t.accountId, 'reauth_required');
      }
      await this.handleError(t.id, t.postId, err, t.attempts);
    }
  }

  private async finishSuccess(id: string, postId: string, remoteId: string, remoteUrl?: string) {
    await this.prisma.socialPostTarget.update({
      where: { id }, data: { status: 'success', remotePostId: remoteId, remoteUrl: remoteUrl ?? null, publishedAt: new Date(), errorCode: null, errorMessage: null, attempts: { increment: 1 } },
    });
    await this.posts.recomputeStatus(postId);
    this.realtime.emitChange('social', { id: postId });
  }

  private async handleError(id: string, postId: string, err: SocialError, attempts: number) {
    const nextAttempt = attempts + 1;
    if (err.retryable && nextAttempt <= MAX_ATTEMPTS) {
      const delayMin = BACKOFF_MIN[Math.min(nextAttempt - 1, BACKOFF_MIN.length - 1)];
      await this.prisma.socialPostTarget.update({
        where: { id },
        data: { status: 'retrying', attempts: { increment: 1 }, nextAttemptAt: new Date(Date.now() + delayMin * 60000), errorCode: err.code, errorMessage: err.message },
      });
    } else {
      await this.fail(id, postId, err.code, err.message, err.retryable, attempts, err.action);
    }
    await this.posts.recomputeStatus(postId);
    this.realtime.emitChange('social', { id: postId });
  }

  private async fail(id: string, postId: string, code: string, message: string, _retryable: boolean, attempts: number, action?: string) {
    await this.prisma.socialPostTarget.update({
      where: { id }, data: { status: 'failed', attempts: attempts + 1, errorCode: code, errorMessage: action ? `${message} — ${action}` : message },
    });
    await this.posts.recomputeStatus(postId);
  }

  @Cron('0 * * * * *') // every minute
  @CatchCron()
  async scheduleDispatcher() {
    if (this.disabled()) return;
    const now = new Date();
    const due = await this.prisma.socialPost.findMany({
      where: { status: 'scheduled', scheduledAt: { lte: now } }, take: 20, select: { id: true },
    });
    for (const p of due) {
      await this.prisma.socialPostTarget.updateMany({
        where: { postId: p.id, status: { in: ['pending', 'cancelled', 'failed'] } },
        data: { status: 'pending', nextAttemptAt: now, errorCode: null, errorMessage: null },
      });
      await this.prisma.socialPost.update({ where: { id: p.id }, data: { status: 'processing' } });
      this.realtime.emitChange('social', { id: p.id });
      this.logger.log(`Dispatched scheduled post ${p.id}`);
    }
  }
}
