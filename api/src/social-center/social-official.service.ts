import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createHmac } from 'crypto';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StorageService } from '../storage/storage.service';
import { CatchCron } from '../common/catch-cron';
import type { RequestUser } from '../common/current-user.decorator';
import { MetaConnectionService } from '../integrations/meta/meta-connection.service';
import { MetaPublishService } from '../marketing-center/meta-publish.service';
import { WriteStep, writesDisabled } from '../marketing-center/meta-publish.rules';
import { canManageAccounts } from './social-center.rules';
import type { MediaRef } from './social-post.rules';
import {
  MAX_OFFICIAL_ATTEMPTS, MEDIA_LINK_TTL_MS, SOCIAL_PUBLISH_PERMISSIONS, containerState, officialPlan, quotaLeft, retryAfterMs, signMedia, verifyMedia,
} from './social-official.rules';

const BY_META = 'system:meta';
const REEL_WAIT_MS = 15 * 60_000;
/** How long a run holds a task while sending it: longer than the slowest set of Meta calls. */
const CLAIM_MS = 10 * 60_000;
/** Raised when a reel's container is still being processed: not a failure, come back in a minute. */
class NotYet extends Error {}

/**
 * Official publishing (2026-11-27, Social Center phase 5): Facebook Pages and Instagram professional
 * accounts enabled on Settings -> Meta, through the company's one Meta connection. Every write goes
 * through MetaPublishService.write: META_WRITES_DISABLED stops it, and each step has an idempotency
 * key in meta_write_log, so a retry continues and never posts twice. A task is 'published' only when
 * Meta returned the post's id - never on a person's word, never for a personal account.
 */
@Injectable()
export class SocialOfficialService {
  private readonly logger = new Logger(SocialOfficialService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly conn: MetaConnectionService,
    private readonly pub: MetaPublishService,
  ) {}

  /**
   * The key that signs media links: its own secret when set, else one DERIVED from the integration key, so
   * the encryption key itself is never the HMAC key. Never the JWT secret. Empty (links refused) when
   * neither is long enough (security review, 2026-11-27).
   */
  private get secret() {
    const own = process.env.SOCIAL_MEDIA_LINK_SECRET ?? '';
    if (own.length >= 32) return own;
    const base = process.env.INTEGRATION_TOKEN_KEY ?? '';
    return base.length >= 16 ? createHmac('sha256', base).update('agency-care/social-media-links/v1').digest('hex') : '';
  }
  private get base() { return (process.env.APP_URL || 'https://agency.chaithanin.com').replace(/\/$/, ''); }

  /** A one-hour link Meta's servers can fetch a file from. */
  mediaLink(fileId: string, now = Date.now()) {
    const exp = now + MEDIA_LINK_TTL_MS;
    return `${this.base}/api/social-center/public-media/${fileId}?exp=${exp}&sig=${signMedia(fileId, exp, this.secret)}`;
  }

  /** The public route behind mediaLink: the signature is the only key. */
  async publicMedia(fileId: string, exp: unknown, sig: unknown) {
    const why = verifyMedia(fileId, exp, sig, this.secret);
    if (why) throw new ForbiddenException(why);
    const row = await this.prisma.socialMediaFile.findUnique({ where: { id: fileId } });
    if (!row) throw new NotFoundException('File not found');
    const { buffer } = await this.storage.getPrivate(row.path);
    return { buffer, mime: row.mime };
  }

  /**
   * The Pages and Instagram professional accounts enabled on Settings -> Meta become Social Center
   * accounts (connection_type 'meta'); one switched off there is switched off here. No token is
   * copied: publishing asks the one Meta connection each time.
   */
  async sync(me: RequestUser | null) {
    if (me && !canManageAccounts(me)) throw new ForbiddenException('A manager refreshes the connected accounts');
    const assets = await this.prisma.metaAsset.findMany({ where: { kind: { in: ['page', 'instagram'] } } });
    let added = 0; let updated = 0; const skipped: string[] = [];
    for (const a of assets) {
      const platform = a.kind === 'page' ? 'facebook' : 'instagram';
      const on = a.enabled && a.visible;
      const existing = await this.prisma.socialAccount.findUnique({ where: { platform_accountRef: { platform, accountRef: a.metaId } } });
      if (existing && existing.connectionType !== 'meta') { skipped.push(`${a.name}: already connected in the older Social Media module`); continue; }
      const data = { accountName: a.label || a.name, accountType: a.kind === 'page' ? 'facebook_page' : 'instagram_professional', status: on ? 'active' : 'inactive', deactivatedAt: on ? null : new Date() };
      if (existing) { await this.prisma.socialAccount.update({ where: { id: existing.id }, data }); updated += 1; }
      else if (on) { await this.prisma.socialAccount.create({ data: { platform, accountRef: a.metaId, connectionType: 'meta', ...data, createdById: me?.id ?? null } }); added += 1; }
    }
    if (me) this.audit.log(me.id, 'update', 'social_account', undefined, { metaSync: true, added, updated });
    return { added, updated, skipped };
  }

  @Cron('5 * * * *')
  @CatchCron()
  async scheduledSync() { return this.sync(null); }

  /** Settings tab: is official publishing ready, and what is missing. */
  async settings() {
    const [status, scopes, official] = await Promise.all([
      this.conn.status().catch(() => null),
      this.conn.grantedScopes().catch(() => [] as string[]),
      this.prisma.socialAccount.count({ where: { connectionType: 'meta', status: 'active', deletedAt: null } }),
    ]);
    return {
      metaConnected: !!(await this.conn.systemToken()),
      connection: status,
      missingPermissions: SOCIAL_PUBLISH_PERMISSIONS.filter((p) => !scopes.includes(p)),
      writesDisabled: writesDisabled(),
      officialAccounts: official,
      mediaLinksReady: !!this.secret,
    };
  }

  /** Every minute: queued official tasks whose time has come go to Meta, ten at a time. */
  @Cron('* * * * *')
  @CatchCron()
  async publishDue(now = Date.now()) {
    if (writesDisabled()) return { skipped: 'META_WRITES_DISABLED' };
    const due = await this.prisma.socialPublishingTask.findMany({
      where: {
        mode: 'official', status: 'queued',
        // the account must still be a live Meta account (security review): switching it off stops its queue
        account: { connectionType: 'meta', status: 'active', deletedAt: null },
        OR: [{ intendedAt: null }, { intendedAt: { lte: new Date(now) } }],
        AND: [{ OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date(now) } }] }, { OR: [{ claimedUntil: null }, { claimedUntil: { lt: new Date(now) } }] }],
      },
      orderBy: [{ intendedAt: 'asc' }, { createdAt: 'asc' }], take: 10,
      include: { account: true, batch: { select: { createdById: true } } },
    });
    let published = 0;
    for (const t of due) if (await this.publishOne(t, now)) published += 1;
    return { due: due.length, published };
  }

  private async pageToken(sys: string, pageId: string): Promise<string> {
    const r = await this.conn.read(sys, `/${pageId}`, { fields: 'access_token' });
    if (!r.ok || typeof r.body.access_token !== 'string') throw new Error(`Meta gave no Page token for ${pageId}: ${r.ok ? 'no access_token' : r.error.message}`);
    return r.body.access_token;
  }

  private async publishOne(t: any, now: number): Promise<boolean> {
    // claim it first: an overlapping run (a slow minute, or the canary) skips a task another run is sending
    const claimed = await this.prisma.socialPublishingTask.updateMany({
      where: { id: t.id, status: 'queued', OR: [{ claimedUntil: null }, { claimedUntil: { lt: new Date(now) } }] },
      data: { claimedUntil: new Date(now + CLAIM_MS) },
    });
    if (!claimed.count) return false;
    const media = (t.media ?? []) as MediaRef[];
    const ctx = { draftId: null, userId: t.batch.createdById as string };
    const k = (step: string) => `social-task:${t.id}:${step}`;
    const id = (b: Record<string, unknown>) => (typeof b.id === 'string' ? b.id : null);
    try {
      const plan = officialPlan(t.platform, media);
      if ('problem' in plan) throw Object.assign(new Error(plan.problem), { final: true });
      const sys = await this.conn.systemToken();
      if (!sys) throw new Error('Meta is not connected');
      let postId: string; let permalink: string | null = null;

      if (t.platform === 'facebook') {
        const pageId = t.account.accountRef;
        const token = await this.pageToken(sys, pageId);
        const w = (key: string, step: WriteStep, path: string, params: Record<string, string>, pick = id) => this.pub.write(token, k(key), step, path, params, ctx, pick);
        if (plan.plan.kind === 'fb_text') {
          postId = await w('post', 'social_post', `/${pageId}/feed`, { message: t.caption });
        } else if (plan.plan.kind === 'fb_photo') {
          postId = await w('post', 'social_post', `/${pageId}/photos`, { url: this.mediaLink(media[0].id, now), caption: t.caption }, (b) => (typeof b.post_id === 'string' ? b.post_id : id(b)));
        } else {
          const photos: string[] = [];
          for (const [i, m] of media.entries()) photos.push(await w(`photo:${i}`, 'social_photo', `/${pageId}/photos`, { url: this.mediaLink(m.id, now), published: 'false' }));
          const params: Record<string, string> = { message: t.caption };
          photos.forEach((p, i) => { params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: p }); });
          postId = await w('post', 'social_post', `/${pageId}/feed`, params);
        }
        const r = await this.conn.read(token, `/${postId}`, { fields: 'permalink_url' });
        if (r.ok && typeof r.body.permalink_url === 'string') permalink = r.body.permalink_url;
      } else {
        const igId = t.account.accountRef;
        const asset = await this.prisma.metaAsset.findUnique({ where: { kind_metaId: { kind: 'instagram', metaId: igId } } });
        if (!asset?.parentId) throw Object.assign(new Error('This Instagram account is not linked to a Page on Settings -> Meta'), { final: true });
        const token = await this.pageToken(sys, asset.parentId);
        const w = (key: string, step: WriteStep, path: string, params: Record<string, string>) => this.pub.write(token, k(key), step, path, params, ctx, id);
        let container: string;
        if (plan.plan.kind === 'ig_image') {
          container = await w('container', 'social_container', `/${igId}/media`, { image_url: this.mediaLink(media[0].id, now), caption: t.caption });
        } else if (plan.plan.kind === 'ig_carousel') {
          const children: string[] = [];
          for (const [i, m] of media.entries()) children.push(await w(`child:${i}`, 'social_container', `/${igId}/media`, { image_url: this.mediaLink(m.id, now), is_carousel_item: 'true' }));
          container = await w('container', 'social_container', `/${igId}/media`, { media_type: 'CAROUSEL', children: children.join(','), caption: t.caption });
        } else {
          container = await w('container', 'social_container', `/${igId}/media`, { media_type: 'REELS', video_url: this.mediaLink(media[0].id, now), caption: t.caption });
          const s = await this.conn.read(token, `/${container}`, { fields: 'status_code' });
          const state = containerState(s.ok ? s.body.status_code : 'ERROR');
          if (state === 'failed') throw Object.assign(new Error(`Instagram could not process the video (${s.ok ? String(s.body.status_code) : s.error.message})`), { final: true });
          if (state === 'wait') {
            // the first wait stamps startedAt (below); more than 15 minutes after it is a failure
            if (t.startedAt && now - new Date(t.startedAt).getTime() > REEL_WAIT_MS) {
              throw Object.assign(new Error('Instagram took more than 15 minutes to process the video'), { final: true });
            }
            throw new NotYet();
          }
        }
        const q = await this.conn.read(token, `/${igId}/content_publishing_limit`, { fields: 'quota_usage,config' });
        if (q.ok && !quotaLeft(q.body)) throw new Error("Instagram's daily limit for posts through the API is reached; it is tried again later");
        postId = await w('publish', 'social_publish', `/${igId}/media_publish`, { creation_id: container });
        const r = await this.conn.read(token, `/${postId}`, { fields: 'permalink' });
        if (r.ok && typeof r.body.permalink === 'string') permalink = r.body.permalink;
      }

      const done = await this.prisma.socialPublishingTask.updateMany({
        where: { id: t.id, status: 'queued' },
        data: { status: 'published', externalId: postId, externalUrl: permalink, confirmedAt: new Date(now), error: null, nextAttemptAt: null, claimedUntil: null },
      });
      if (!done.count) {
        // cancelled while Meta was posting it: the post IS live, so it is recorded on the task, not lost
        await this.prisma.socialPublishingTask.update({ where: { id: t.id }, data: { externalId: postId, externalUrl: permalink, claimedUntil: null } });
        await this.prisma.socialTaskEvent.create({ data: { taskId: t.id, fromStatus: t.status, toStatus: 'cancelled', byId: BY_META, note: `Meta published it after it was cancelled: ${permalink ?? postId}` } });
      }
      if (done.count) {
        await this.prisma.socialTaskEvent.create({ data: { taskId: t.id, fromStatus: 'queued', toStatus: 'published', byId: BY_META, note: permalink ?? postId } });
        await this.prisma.socialAccount.update({ where: { id: t.accountId }, data: { lastConfirmedAt: new Date(now) } });
        this.audit.log(t.batch.createdById, 'create', 'social_official_post', t.id, { platform: t.platform, postId, permalink });
      }
      return !!done.count;
    } catch (e) {
      if (e instanceof NotYet) {
        await this.prisma.socialPublishingTask.update({ where: { id: t.id }, data: { nextAttemptAt: new Date(now + 60_000), startedAt: t.startedAt ?? new Date(now), claimedUntil: null } });
        return false;
      }
      if (e instanceof ConflictException) {
        // another run is sending this step right now: not a failure, not an attempt
        await this.prisma.socialPublishingTask.update({ where: { id: t.id }, data: { claimedUntil: null, nextAttemptAt: new Date(now + 60_000) } });
        return false;
      }
      // No answer from Meta: it may have posted. A second try could post twice, so a person checks first.
      const noAnswer = e instanceof ServiceUnavailableException && /No answer from Meta/.test((e as Error).message);
      const attempts = (t.attempts ?? 0) + 1;
      const final = (e as { final?: boolean }).final || noAnswer || attempts >= MAX_OFFICIAL_ATTEMPTS;
      const message = (noAnswer ? `Meta did not answer, so it may have been posted. Check the Page or account before retrying. (${(e as Error).message})` : (e as Error).message).slice(0, 1000);
      await this.prisma.socialPublishingTask.updateMany({
        where: { id: t.id, status: 'queued' },
        data: final ? { status: 'failed', attempts, error: message, nextAttemptAt: null, claimedUntil: null } : { attempts, error: `${message} (attempt ${attempts} of ${MAX_OFFICIAL_ATTEMPTS})`, nextAttemptAt: new Date(now + retryAfterMs(attempts)), claimedUntil: null },
      });
      if (final) await this.prisma.socialTaskEvent.create({ data: { taskId: t.id, fromStatus: 'queued', toStatus: 'failed', byId: BY_META, note: message } });
      this.logger.warn(`official task ${t.id}: ${message}`);
      return false;
    }
  }
}
