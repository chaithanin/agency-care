import { Controller, Get, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { InternalOnlyGuard } from '../common/internal-only.guard';
import { MarketingReportService } from './marketing-report.service';
import { MetaAdsSync } from './meta-ads.sync';

/**
 * Marketing Report — ad spend and the leads it bought.
 *
 * Gated to manager and above, the same as the Omnichannel and KPI reports: these are spend figures
 * for three ad accounts, not something every employee needs. `InternalOnlyGuard` keeps agency users
 * out regardless of role.
 *
 * If the marketing team itself should see this, that is one more role or position in the `@Roles`
 * line below — but it is the owner's call who sees the money, so it is not assumed here.
 */
@UseGuards(JwtAuthGuard, InternalOnlyGuard)
@Controller('marketing-report')
export class MarketingReportController {
  constructor(private readonly svc: MarketingReportService, private readonly sync: MetaAdsSync) {}

  /** Everything the page needs, in one request. See the service for why it is not nine. */
  @Get('snapshot')
  @Roles('admin', 'super_admin', 'manager', 'marketing')
  snapshot() {
    return this.svc.snapshot();
  }

  /** Whether the Meta connector is wired, and what it would pull. Admins run the connector. */
  @Get('connection')
  @Roles('admin', 'super_admin', 'manager', 'marketing')
  connection() {
    return this.svc.connection();
  }

  /**
   * Pull now, instead of waiting for the next hourly run. Admin only: it spends API quota and
   * writes the table every report then reads.
   *
   * The note here used to say 06:40. `MetaAdsSync.scheduled` is `0 9-18 * * *` Asia/Bangkok —
   * hourly through the working day, nothing overnight.
   */
  @Post('sync')
  @Roles('admin', 'super_admin')
  runSync() {
    return this.sync.run();
  }

  /** Just the header facts — what the data covers and how far behind it is. */
  @Get('meta')
  @Roles('admin', 'super_admin', 'manager', 'marketing')
  meta() {
    return this.svc.meta();
  }
}
