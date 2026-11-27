import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/guards';
import type { RequestUser } from '../common/current-user.decorator';
import { MetaAudienceService } from './meta-audience.service';
import { MetaCapiService } from './meta-capi.service';

/**
 * Marketing Center phase 5 (2026-11-27): audiences and the Conversions API - the two places where
 * customer data (consenting customers only, hashed) is sent to Meta. Marketing defines; a manager
 * sends (checked in the services).
 */
@Controller('marketing-center')
export class MarketingDataController {
  constructor(private readonly audiences: MetaAudienceService, private readonly capi: MetaCapiService) {}

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Get('audiences')
  list() { return this.audiences.list(); }

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Post('audiences/preview')
  preview(@Body() body: { filter?: unknown }) { return this.audiences.preview(body?.filter); }

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Post('audiences')
  create(@CurrentUser() me: RequestUser, @Body() body: Record<string, unknown>) { return this.audiences.create(me, body); }

  @Roles('manager', 'super_admin')
  @Post('audiences/:id/sync')
  sync(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.audiences.sync(me, id); }

  @Roles('manager', 'super_admin')
  @Post('audiences/:id/lookalike')
  lookalike(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.audiences.lookalike(me, id, body); }

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Get('capi')
  capiOverview() { return this.capi.overview(); }

  @Roles('manager', 'super_admin')
  @Post('capi/run')
  capiRun(@CurrentUser() me: RequestUser) { return this.capi.runNow(me); }
}
