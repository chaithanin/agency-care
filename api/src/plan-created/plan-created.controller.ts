import { Body, Controller, Get, Put } from '@nestjs/common';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { PlanCreatedService } from './plan-created.service';

/**
 * Who is told when somebody enters a plan — the list under the "New Plan Entered" switch on the
 * Notification Center page (2026-12-12). Anyone signed in may look, like the switches themselves;
 * only those who may change the switches may change the list (checked in the service as well,
 * because RolesGuard lets the manager role through every @Roles list).
 */
@Controller('notifications/plan-created')
export class PlanCreatedController {
  constructor(private readonly svc: PlanCreatedService) {}

  @Get('recipients')
  recipients(@CurrentUser() user: RequestUser) {
    return this.svc.settings(user);
  }

  @Roles('admin', 'super_admin', 'manager')
  @Put('recipients')
  save(@CurrentUser() user: RequestUser, @Body() body: { userIds?: unknown; version?: unknown }) {
    return this.svc.save(user, body);
  }
}
