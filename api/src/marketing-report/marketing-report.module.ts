import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketingReportController } from './marketing-report.controller';
import { MarketingReportService } from './marketing-report.service';
import { MetaAdsClient } from './meta-ads.client';
import { MetaAdsSync } from './meta-ads.sync';

/**
 * PrismaModule arrived with the Meta connector (2026-10-30): the report now reads
 * `meta_ad_insights` when the sync has written any, and falls back to the committed snapshot while
 * that table is empty — which is its state until a token is configured.
 */
@Module({
  imports: [PrismaModule],
  controllers: [MarketingReportController],
  providers: [MarketingReportService, MetaAdsClient, MetaAdsSync],
  exports: [MarketingReportService],
})
export class MarketingReportModule {}
