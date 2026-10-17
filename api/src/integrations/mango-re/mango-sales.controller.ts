import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../../auth/guards';
import { CurrentUser, RequestUser } from '../../common/current-user.decorator';
import { MangoSalesService } from './mango-sales.service';

/**
 * Mango RE sales, read only (owner, 2026-10-17).
 *
 * Reading is open to the roles that already read reports; SYNCING is an administrator's action and
 * is checked again in the service against the permanent role, because RolesGuard lets a manager and
 * a super admin through every `@Roles` list.
 */
@Controller('mango-sales')
@UseGuards(JwtAuthGuard)
export class MangoSalesController {
  constructor(private readonly svc: MangoSalesService) {}

  /** Whether Mango is connected at all, and when it was last read. */
  @Get('status')
  status() {
    return this.svc.status();
  }

  @Roles('admin', 'closer')
  @Get()
  sales(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('basis') basis?: string,
    @Query('maincode') maincode?: string,
  ) {
    return this.svc.sales(user, { from, to, basis, maincode });
  }

  @Roles('admin', 'super_admin')
  @Post('sync')
  sync(@CurrentUser() user: RequestUser) {
    return this.svc.sync(user);
  }
}
