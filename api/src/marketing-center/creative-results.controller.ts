import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/guards';
import type { RequestUser } from '../common/current-user.decorator';
import { CreativeLibraryService } from './creative-library.service';
import { CampaignResultsService } from './campaign-results.service';

const MARKETING_UP = ['admin', 'super_admin', 'manager', 'marketing'] as const;

/** Marketing Center phase 5 (2026-11-27): the creative library, and CRM results per campaign. */
@Controller('marketing-center')
export class CreativeResultsController {
  constructor(private readonly creatives: CreativeLibraryService, private readonly results: CampaignResultsService) {}

  @Roles(...MARKETING_UP)
  @Get('results')
  campaignResults(@Query('days') days?: string) { return this.results.results(days); }

  @Roles(...MARKETING_UP)
  @Get('creatives')
  list(@Query() q: { kind?: string; language?: string; search?: string; archived?: string }) { return this.creatives.list(q); }

  @Roles(...MARKETING_UP)
  @Get('creatives/picker')
  picker() { return this.creatives.picker(); }

  @Roles(...MARKETING_UP)
  @Post('creatives/suggest')
  suggest(@CurrentUser() me: RequestUser, @Body() body: Record<string, unknown>) { return this.creatives.suggest(me, body); }

  @Roles(...MARKETING_UP)
  @Get('creatives/:id/history')
  history(@Param('id') id: string) { return this.creatives.history(id); }

  @Roles(...MARKETING_UP)
  @Post('creatives')
  create(@CurrentUser() me: RequestUser, @Body() body: Record<string, unknown>) { return this.creatives.create(me, body); }

  @Roles(...MARKETING_UP)
  @Patch('creatives/:id')
  update(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.creatives.update(me, id, body); }

  @Roles(...MARKETING_UP)
  @Post('creatives/:id/version')
  newVersion(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.creatives.newVersion(me, id, body); }

  @Roles(...MARKETING_UP)
  @Post('creatives/:id/archive')
  archive(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: { archived?: boolean }) { return this.creatives.archive(me, id, body?.archived !== false); }
}
