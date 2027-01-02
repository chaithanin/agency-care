import { Module, type Provider } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { GoogleSearchConsoleClient } from './search-console.client';
import { SampleSearchConsoleClient, isSampleSource } from './search-console.sample';
import { SeoRankingController } from './seo-ranking.controller';
import { MemorySeoRankingStore } from './seo-ranking.memory-store';
import { PrismaSeoRankingStore } from './seo-ranking.prisma-store';
import { KEYWORDS_FROM_FILE, normalizeKeyword } from './seo-ranking.rules';
import { SEO_CLIENT, SeoRankingService } from './seo-ranking.service';
import { SEO_STORE } from './seo-ranking.store';

/**
 * Where the report's figures come from and where they are kept. Normally: Google Search Console, as
 * the Cloud Run service's own account (no key), and the two tables seo_keywords / seo_ranking_weeks.
 * With SEO_RANKING_SOURCE=sample (a developer's machine only; deploy.ps1 never sets it): made-up figures
 * kept in memory, so they can never reach the real tables.
 */
export function seoRankingProviders(sample = isSampleSource()): Provider[] {
  return sample
    ? [
        { provide: SEO_CLIENT, useValue: new SampleSearchConsoleClient() },
        { provide: SEO_STORE, useValue: new MemorySeoRankingStore(KEYWORDS_FROM_FILE.map(normalizeKeyword)) },
      ]
    : [
        { provide: SEO_CLIENT, useFactory: () => new GoogleSearchConsoleClient() },
        { provide: SEO_STORE, useFactory: (prisma: PrismaService) => new PrismaSeoRankingStore(prisma), inject: [PrismaService] },
      ];
}

/**
 * SEO keyword ranking report (owner, 2026-12-31): Marketing › SEO Ranking, for marketing staff and
 * managers. A daily check at 10:00 Bangkok stores each finished week; nothing is sent to anybody.
 */
@Module({
  controllers: [SeoRankingController],
  providers: [SeoRankingService, ...seoRankingProviders()],
  // the Marketing chat reads the latest week (2027-01-02)
  exports: [SeoRankingService],
})
export class SeoRankingModule {}
