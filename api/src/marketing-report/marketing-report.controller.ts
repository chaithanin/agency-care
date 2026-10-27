import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { InternalOnlyGuard } from '../common/internal-only.guard';
import { MarketingReportService } from './marketing-report.service';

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
  constructor(private readonly svc: MarketingReportService) {}

  /** Everything the page needs, in one request. See the service for why it is not nine. */
  @Get('snapshot')
  @Roles('admin', 'super_admin', 'manager')
  snapshot() {
    return this.svc.snapshot();
  }

  /** Just the header facts — what the data covers and how far behind it is. */
  @Get('meta')
  @Roles('admin', 'super_admin', 'manager')
  meta() {
    return this.svc.meta();
  }
}
