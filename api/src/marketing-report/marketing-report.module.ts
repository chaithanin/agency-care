import { Module } from '@nestjs/common';
import { MarketingReportController } from './marketing-report.controller';
import { MarketingReportService } from './marketing-report.service';

/**
 * No PrismaModule import, on purpose: this report reads a committed snapshot and touches no table.
 * The day it reads one, that is the import to add — and the only change outside the service.
 */
@Module({
  controllers: [MarketingReportController],
  providers: [MarketingReportService],
  exports: [MarketingReportService],
})
export class MarketingReportModule {}
