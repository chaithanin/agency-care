import { Controller, Get, Param, Query } from '@nestjs/common';
import { Roles } from '../auth/guards';
import { MarketingCenterService } from './marketing-center.service';

/**
 * Marketing Center (owner, 2026-11-26: "marketing staff and managers; administrators connect
 * accounts"). Read only — the same people who read the Marketing Report.
 */
@Controller('marketing-center')
export class MarketingCenterController {
  constructor(private readonly svc: MarketingCenterService) {}

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Get('campaigns')
  campaigns(@Query('days') days?: string, @Query('account') account?: string, @Query('status') status?: string) {
    return this.svc.campaigns({ days, account, status });
  }

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Get('campaigns/:metaId')
  campaign(@Param('metaId') metaId: string, @Query('days') days?: string) {
    return this.svc.campaign(metaId, days);
  }
}
