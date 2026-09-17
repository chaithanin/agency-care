import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ForbiddenException } from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { OutboxService } from './outbox.service';
import { ChannelSet } from './channels';

@UseGuards(JwtAuthGuard)
@Controller('notification-outbox')
export class OutboxController {
  constructor(private readonly svc: OutboxService) {}

  /** My per-event channel choices, plus whether LINE/Email are usable for me. */
  @Get('settings')
  settings(@CurrentUser() user: RequestUser) {
    return this.svc.userSettings(user.id);
  }

  @Post('settings/:eventKey')
  setPref(@CurrentUser() user: RequestUser, @Param('eventKey') eventKey: string, @Body() body: ChannelSet) {
    return this.svc.setUserPref(user.id, eventKey, body);
  }

  /** Admin: per-role defaults. A user's own choice still beats these. */
  @Roles('admin', 'manager', 'super_admin')
  @Get('role-defaults')
  roleDefaults(@Query('role') role: string) {
    return this.svc.roleDefaults(role);
  }

  @Roles('admin', 'manager', 'super_admin')
  @Post('role-defaults/:role/:eventKey')
  setRoleDefault(@CurrentUser() user: RequestUser, @Param('role') role: string, @Param('eventKey') eventKey: string, @Body() body: ChannelSet) {
    if (!['admin', 'super_admin', 'manager'].includes(user.role ?? '')) throw new ForbiddenException();
    return this.svc.setRoleDefault(role, eventKey, body);
  }
}
