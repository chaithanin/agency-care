import { Body, Controller, Delete, Get, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser, Roles, ExportOnly } from '../auth/guards';
import type { RequestUser } from '../common/current-user.decorator';
import { CONTENT_ROLES } from '../marketing-content/marketing-content.rules';
import { SeoRankingService } from './seo-ranking.service';

const body = (b: unknown) => (b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {});

/**
 * SEO keyword ranking report (owner, 2026-12-31): Marketing > Reports > SEO ranking. The same people
 * as the Content Planner (marketing staff, by role or the MARKETING department, and managers), so the
 * planner's own list is used rather than a copy of it. "Fetch again" is for managers (the service).
 */
@Roles(...CONTENT_ROLES)
@Controller('seo-ranking')
export class SeoRankingController {
  constructor(private readonly svc: SeoRankingService) {}

  @Get('meta')
  meta(@CurrentUser() me: RequestUser) { return this.svc.meta(me); }

  @Get('weeks/:weekTo')
  week(@Param('weekTo') weekTo: string) { return this.svc.week(weekTo); }

  /** The template's layout, for the PDF the page draws. */
  @Get('weeks/:weekTo/sheet')
  sheet(@Param('weekTo') weekTo: string) { return this.svc.sheet(weekTo); }

  @ExportOnly()
  @Get('weeks/:weekTo/excel')
  async excel(@Param('weekTo') weekTo: string, @Res() res: Response) {
    const { name, buffer } = await this.svc.excel(weekTo);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(buffer);
  }

  @Post('run')
  run(@CurrentUser() me: RequestUser, @Body() b: unknown) { return this.svc.runByHand(me, body(b).weekTo); }

  @Get('keywords')
  keywords() { return this.svc.keywords(); }

  @Post('keywords')
  addKeyword(@CurrentUser() me: RequestUser, @Body() b: unknown) { return this.svc.addKeyword(me, body(b).keyword); }

  @Delete('keywords/:id')
  removeKeyword(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.svc.removeKeyword(me, id); }
}
