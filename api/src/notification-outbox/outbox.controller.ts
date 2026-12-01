import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ForbiddenException } from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { OutboxService } from './outbox.service';
import { ChannelSet, canManageNotifications } from './channels';

@UseGuards(JwtAuthGuard)
@Controller('notification-outbox')
export class OutboxController {
  constructor(private readonly svc: OutboxService) {}

  /** My per-event channel choices, plus whether LINE/Email are usable for me. */
  @Get('settings')
  settings(@CurrentUser() user: RequestUser) {
    return this.svc.userSettings(user.id);
  }

  /** `canManageNotifications` — admin, super_admin and manager may choose their own; the rest are refused. */
  @Post('settings/:eventKey')
  setPref(@CurrentUser() user: RequestUser, @Param('eventKey') eventKey: string, @Body() body: ChannelSet) {
    return this.svc.setUserPref(user.id, user.role, eventKey, body);
  }

  /** Per-role defaults. Anyone who manages staff may look; only admins / super admins may change. */
  @Roles('admin', 'manager', 'super_admin')
  @Get('role-defaults')
  roleDefaults(@Query('role') role: string) {
    return this.svc.roleDefaults(role);
  }

  // Checked here as well as by @Roles: the global RolesGuard lets the manager role through every
  // @Roles list, and managers must not change what other people receive.
  @Roles('admin', 'manager', 'super_admin')
  @Post('role-defaults/:role/:eventKey')
  setRoleDefault(@CurrentUser() user: RequestUser, @Param('role') role: string, @Param('eventKey') eventKey: string, @Body() body: ChannelSet) {
    if (!canManageNotifications(user.role)) throw new ForbiddenException('Only an administrator, super admin or manager can change notification defaults.');
    return this.svc.setRoleDefault(role, eventKey, body, user.id);
  }

  /** Undo: drop the override so the event's own default applies again. Same guard as setting one. */
  @Roles('admin', 'manager', 'super_admin')
  @Delete('role-defaults/:role/:eventKey')
  clearRoleDefault(@CurrentUser() user: RequestUser, @Param('role') role: string, @Param('eventKey') eventKey: string) {
    if (!canManageNotifications(user.role)) throw new ForbiddenException('Only an administrator, super admin or manager can change notification defaults.');
    return this.svc.clearRoleDefault(role, eventKey, user.id);
  }
}
