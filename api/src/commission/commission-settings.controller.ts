import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { CommissionSettingsService } from './commission-settings.service';

/**
 * Commission PR 1. Reading is open to anyone signed in — the agency form needs the defaults to show
 * 8% / 3%, and salespeople need to see what rate their deals start from. Changing the defaults is
 * checked against `user.role` in the service (the global RolesGuard lets manager/super_admin through
 * every @Roles list, so it cannot be relied on for an admin-only rule).
 */
@Controller('commission-settings')
export class CommissionSettingsController {
  constructor(private service: CommissionSettingsService) {}

  @Get()
  get(@CurrentUser() user: RequestUser) {
    return this.service.get(user);
  }

  @Patch()
  update(@CurrentUser() user: RequestUser, @Body() body: { companyDefaultPct?: unknown; freelanceDefaultPct?: unknown }) {
    return this.service.update(user, body);
  }

  @Get('agency/:agencyId')
  agencyRate(@CurrentUser() user: RequestUser, @Param('agencyId') agencyId: string) {
    return this.service.agencyRate(agencyId, user);
  }
}
