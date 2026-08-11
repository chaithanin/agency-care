import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProviderFactory } from './providers/provider.factory';
import { SocialAccountService } from './social-account.service';
import { Platform } from './providers/social-provider.interface';

@Injectable()
export class SocialAnalyticsService {
  private readonly logger = new Logger(SocialAnalyticsService.name);
  constructor(private prisma: PrismaService, private providers: ProviderFactory, private accounts: SocialAccountService) {}

  /** Aggregate stored analytics by platform over a date window (days). */
  async overview(days = 30) {
    const since = new Date(Date.now() - days * 24 * 3600 * 1000);
    const rows = await this.prisma.socialPostAnalytics.findMany({
      where: { fetchedAt: { gte: since } },
      include: { target: { select: { platform: true } } },
    });
    const byPlatform: Record<string, any> = {};
    const totals = { impressions: 0, reach: 0, likes: 0, comments: 0, shares: 0, views: 0, clicks: 0, posts: 0 };
    for (const r of rows) {
      const p = r.target?.platform ?? 'unknown';
      const b = (byPlatform[p] ??= { impressions: 0, reach: 0, likes: 0, comments: 0, shares: 0, views: 0, clicks: 0, posts: 0 });
      for (const k of ['impressions', 'reach', 'likes', 'comments', 'shares', 'views', 'clicks'] as const) {
        b[k] += (r as any)[k] ?? 0; (totals as any)[k] += (r as any)[k] ?? 0;
      }
      b.posts += 1; totals.posts += 1;
    }
    const publishedPosts = await this.prisma.socialPost.count({ where: { status: { in: ['published', 'partially_published'] }, createdAt: { gte: since } } });
    return { days, totals: { ...totals, publishedPosts }, byPlatform };
  }

  /** Pull fresh analytics for a post's successful targets from each provider and snapshot them. */
  async refreshForPost(postId: string) {
    const targets = await this.prisma.socialPostTarget.findMany({ where: { postId, status: 'success', remotePostId: { not: null } } });
    let updated = 0;
    for (const t of targets) {
      const built = await this.accounts.buildAuth(t.accountId);
      if (!built) continue;
      try {
        const a = await this.providers.get(t.platform as Platform).getAnalytics(built.auth, t.remotePostId!);
        await this.prisma.socialPostAnalytics.create({
          data: {
            targetId: t.id, impressions: a.impressions ?? 0, reach: a.reach ?? 0, likes: a.likes ?? 0,
            comments: a.comments ?? 0, shares: a.shares ?? 0, views: a.views ?? 0, clicks: a.clicks ?? 0, raw: (a.raw ?? {}) as any,
          },
        });
        updated++;
      } catch (e) { this.logger.warn(`analytics ${t.id}: ${(e as Error)?.message}`); }
    }
    return { updated };
  }

  async forPost(postId: string) {
    return this.prisma.socialPostAnalytics.findMany({
      where: { target: { postId } },
      include: { target: { select: { platform: true, accountId: true } } },
      orderBy: { fetchedAt: 'desc' },
    });
  }
}
