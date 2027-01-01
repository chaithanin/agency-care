import { BadRequestException, Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser, JwtAuthGuard, Roles } from '../auth/guards';
import type { RequestUser } from '../common/current-user.decorator';
import { PAGE_VISIT_READERS, pageKeyOk } from './page-visits.rules';
import { PageVisitsService, type VisitQuery } from './page-visits.service';

/**
 * Page visits (owner, 2027-01-02). Every signed-in person's app notes the page they open; only
 * managers and administrators read who opened what - the same people who read the audit log.
 */
@UseGuards(JwtAuthGuard)
@Controller('page-visits')
export class PageVisitsController {
  constructor(private readonly visits: PageVisitsService) {}

  /** The page just opened. Nothing comes back; a failure never stops the page. */
  @Post()
  @HttpCode(204)
  async record(@CurrentUser() user: RequestUser, @Body('page') page: unknown): Promise<void> {
    const key = pageKeyOk(page);
    if (!key) throw new BadRequestException('Unknown page');
    // someone looking through another person's account: the visit is not that person's
    if (!user?.id || user.isImpersonated) return;
    await this.visits.record(user.id, key);
  }

  /** Who opened the page (or every page, `scope=all`) in the days: times, days, first and last. */
  @Get()
  @Roles(...PAGE_VISIT_READERS)
  list(@Query() q: VisitQuery) {
    return this.visits.list(q);
  }

  /** One person's days on the page (or on every page). */
  @Get('days')
  @Roles(...PAGE_VISIT_READERS)
  days(@Query() q: VisitQuery) {
    return this.visits.days(q);
  }
}
