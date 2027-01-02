import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { SalesHoldingService } from './sales-holding.service';

/**
 * Sales & Holding (owner, 2027-01-02): Reports › Sales. `?from=&to=` (Bangkok days, this month by
 * default) and `?view=both|sales|holding`.
 *
 * Who may read it is decided in the service (`assertMayRead`): management and closers by role, and
 * the Agency Support Manager / Businessman by POSITION, which `@Roles` cannot express. Never an
 * external agency login: it names customers, sellers and money.
 */
@Controller('sales-holding')
@UseGuards(InternalOnlyGuard)
@InternalSection('Sales & Holding')
export class SalesHoldingController {
  constructor(private readonly service: SalesHoldingService) {}

  @Get()
  report(@CurrentUser() user: RequestUser, @Query('from') from?: string, @Query('to') to?: string, @Query('view') view?: string) {
    return this.service.report(user, { from, to, view });
  }
}
