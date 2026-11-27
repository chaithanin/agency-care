import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/guards';
import type { RequestUser } from '../common/current-user.decorator';
import { OnlineSaleService } from './online-sale.service';

/**
 * Online Sale (owner, 2026-11-27). `sales` is admitted at the guard only because an Online Sale
 * holds that role; the service then requires the Online Sale POSITION or a manager role on every
 * route, so a field seller is refused there.
 */
@Roles('manager', 'admin', 'super_admin', 'sales')
@Controller('online-sale')
export class OnlineSaleController {
  constructor(private readonly svc: OnlineSaleService) {}

  /** Whether the signed-in person may use Online Sale — the menu asks this. */
  @Get('access')
  access(@CurrentUser() user: RequestUser) {
    return this.svc.access(user);
  }

  @Get('queue')
  queue(@CurrentUser() user: RequestUser, @Query() q: { view?: string; origin?: string; search?: string; page?: string }) {
    return this.svc.queue(user, q);
  }

  @Get('sellers')
  sellers(@CurrentUser() user: RequestUser) {
    return this.svc.sellers(user);
  }

  @Post('assign')
  assign(@CurrentUser() user: RequestUser, @Body() body: { leadIds?: unknown; employeeId?: unknown }) {
    return this.svc.assign(user, body);
  }

  @Get('summary')
  summary(@CurrentUser() user: RequestUser, @Query() q: { from?: string; to?: string }) {
    return this.svc.summary(user, q);
  }
}
