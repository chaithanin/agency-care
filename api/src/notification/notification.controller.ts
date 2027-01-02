import { Body, Controller, Delete, ForbiddenException, Get, Optional, Param, Patch, Post, Query } from '@nestjs/common';
import { canManageNotifications } from '../notification-outbox/channels';
import { IsOptional, IsString, IsBoolean } from 'class-validator';
import { NotificationService } from './notification.service';
import { SmartNotificationService } from './smart-notification.service';
import { PlanEscalationService } from './plan-escalation.service';
import { LineService } from './line.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { ToMeService } from '../to-me/to-me.service';

class RunDto {
  @IsOptional()
  @IsString()
  date?: string;
}

// The catalog of every notification now lives in notification-gate/registry.ts — one list for the
// page, the switches and the senders (owner's decision 2026-09-22: every notification has a switch).

class SettingPatchDto {
  @IsOptional() @IsBoolean() isEnabled?: boolean;
  @IsOptional() @IsBoolean() channelInApp?: boolean;
  @IsOptional() @IsBoolean() channelPush?: boolean;
  @IsOptional() @IsBoolean() channelLine?: boolean;
  @IsOptional() @IsBoolean() channelEmail?: boolean;
  @IsOptional() @IsBoolean() channelSms?: boolean;
  @IsOptional() @IsString() cronTime?: string;
}

class TemplateDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() event?: string;
  @IsOptional() channels?: string[];
  @IsOptional() @IsString() subject?: string;
  @IsOptional() @IsString() body?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

@Controller('notifications')
export class NotificationController {
  constructor(
    private service: NotificationService,
    private smart: SmartNotificationService,
    private escalation: PlanEscalationService,
    private line: LineService,
    @Optional() private toMe?: ToMeService,
  ) {}

  /** LINE Checker — one-shot health of every condition a LINE report must pass. */
  @Roles('admin', 'manager', 'super_admin', 'closer')
  @Get('line-health')
  lineHealth() {
    return this.smart.lineHealth();
  }

  /** LINE message-sending report (for the LINE Checker export to PDF/Excel). */
  @Roles('admin', 'manager', 'super_admin', 'closer')
  @Get('line-report')
  lineReport(@Query('from') from?: string, @Query('to') to?: string, @Query('limit') limit?: string) {
    return this.smart.lineReport({ from, to, limit: limit ? Number(limit) : undefined });
  }

  /** Send a test LINE message to the current user's own linked account (end-to-end proof). */
  @Post('line-test-self')
  lineTestSelf(@CurrentUser() user: RequestUser) {
    return this.smart.lineTestSelf(user.employeeId);
  }

  /** Send a test LINE message to a chosen linked staff member (for admins without an employee record). */
  @Roles('admin', 'manager', 'super_admin', 'closer')
  @Post('line-test')
  lineTest(@Body('employeeId') employeeId: string) {
    return this.smart.lineTest(employeeId ?? '');
  }

  // ---- Plan adherence: manager report (off-plan activities + notification history) ----
  @Roles('admin', 'closer', 'manager', 'super_admin')
  @Get('plan-adherence')
  planAdherence(@Query('from') from?: string, @Query('to') to?: string) {
    return this.escalation.adherenceReport(from, to);
  }

  // ---- Manual trigger (admin) — L1 reminder / L2+L3 escalation ----
  @Roles('admin', 'manager', 'super_admin')
  @Post('plan-escalation/run')
  runPlanEscalation(@Query('level') level?: string) {
    return level === '2' ? this.escalation.runEscalations() : this.escalation.runReminders();
  }

  // ---- In-App (all roles) ----
  @Get('my')
  getMyNotifications(@CurrentUser() user: RequestUser, @Query('limit') limit?: string) {
    return this.service.getMyNotifications(user.id, limit ? Number(limit) : 50);
  }

  /**
   * The bell's count, and To me's with it (owner, 2027-01-02): `toMe` is everything red in To me,
   * `waiting` the approvals and requests waiting for you now. One request a minute serves the bell
   * and every To me button. If To me cannot be read, the bell's own count still comes back.
   */
  @Get('my/unread-count')
  async getUnreadCount(@CurrentUser() user: RequestUser) {
    const [bell, toMe] = await Promise.all([
      this.service.getUnreadCount(user.id),
      this.toMe ? this.toMe.counts(user).catch(() => null) : Promise.resolve(null),
    ]);
    return { ...bell, toMe: toMe?.toMe ?? null, waiting: toMe?.waiting ?? null };
  }

  @Patch('my/:id/read')
  markRead(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.markRead(user.id, id);
  }

  @Patch('my/read-all')
  markAllRead(@CurrentUser() user: RequestUser) {
    return this.service.markAllRead(user.id);
  }

  // ---- Classic triggers (admin/closer) ----
  @Roles('admin', 'closer')
  @Post('run')
  run(@Body() dto: RunDto) {
    return this.service.notifyPendingVisits(dto.date);
  }

  @Roles('admin', 'closer')
  @Post('daily-schedule')
  dailySchedule(@Body() dto: RunDto) {
    return this.service.notifyDailySchedule(dto.date);
  }

  @Roles('admin', 'closer')
  @Post('tomorrow-schedule')
  tomorrowSchedule(@Body() dto: RunDto) {
    return this.service.notifyTomorrowSchedule(dto.date);
  }

  @Roles('admin', 'closer', 'manager', 'super_admin')
  @Post('underplanned')
  underplanned(@Body() dto: RunDto) {
    return this.service.notifyUnderplanned(dto.date, 3);
  }

  @Roles('admin', 'closer')
  @Post('team-no-checkin')
  teamNoCheckin(@Body() dto: RunDto) {
    return this.service.notifyTeamNoCheckin(dto.date);
  }

  @Roles('admin', 'closer')
  @Post('low-plan')
  lowPlan(@Body() dto: RunDto) {
    return this.service.notifyLowPlanCount(dto.date);
  }

  @Roles('admin', 'closer')
  @Post('daily-summary')
  dailySummary(@Body() dto: RunDto) {
    return this.service.dailyAdminSummary(dto.date);
  }

  // ---- Smart Notification Center: Settings ----
  @Roles('admin', 'manager')
  @Get('smart/settings')
  getSettings() {
    return this.smart.getSettings();
  }

  /**
   * The Notification Center page: the four channel masters and every notification, each with its
   * On/Off-for-everyone state. Anyone signed in may look; only admins / super admins may change.
   */
  @Get('switches')
  switches() {
    return this.smart.switches();
  }

  // The company-wide switches: administrators and super admins (IT) only. Checked here as well as by
  // @Roles, because the global RolesGuard lets the manager role through every @Roles list.
  @Roles('admin', 'manager', 'super_admin')
  @Patch('smart/settings/:notifType')
  updateSetting(@CurrentUser() user: RequestUser, @Param('notifType') notifType: string, @Body() dto: SettingPatchDto) {
    if (!canManageNotifications(user.role)) throw new ForbiddenException('Only an administrator, super admin or manager can switch notifications on or off.');
    return this.smart.updateSetting(notifType, dto, user.id);
  }

  // ---- Notification Templates ----
  @Roles('admin', 'closer')
  @Get('templates')
  listTemplates() {
    return this.smart.listTemplates();
  }

  @Roles('admin', 'manager')
  @Post('templates')
  createTemplate(@Body() dto: TemplateDto, @CurrentUser() user?: RequestUser) {
    return this.smart.createTemplate({
      name: dto.name ?? 'Untitled',
      event: dto.event ?? 'daily_brief',
      channels: dto.channels ?? [],
      subject: dto.subject,
      body: dto.body ?? '',
      isActive: dto.isActive,
    }, user?.id);
  }

  @Roles('admin', 'manager')
  @Patch('templates/:id')
  updateTemplate(@Param('id') id: string, @Body() dto: TemplateDto, @CurrentUser() user?: RequestUser) {
    return this.smart.updateTemplate(id, dto, user?.id);
  }

  @Roles('admin', 'manager')
  @Delete('templates/:id')
  deleteTemplate(@Param('id') id: string, @CurrentUser() user?: RequestUser) {
    return this.smart.deleteTemplate(id, user?.id);
  }

  // ---- Smart Notification Center: Logs ----
  @Roles('admin', 'closer')
  @Get('smart/logs')
  getLogs(
    @Query('notifType') notifType?: string,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
  ) {
    return this.smart.getLogs({ notifType, status, from, to, limit: limit ? Number(limit) : 200 });
  }

  @Patch('smart/logs/:id/read')
  markLogRead(@Param('id') id: string) {
    return this.smart.markLogRead(id);
  }

  // ---- Smart Notification Center: Manual triggers ----
  @Roles('admin', 'manager')
  @Post('smart/send/:type')
  sendSmart(@Param('type') type: string, @Body() dto: RunDto) {
    return this.smart.sendTest(type as 'daily_brief' | 'midday' | 'afternoon' | 'evening', dto.date);
  }

  // ---- LINE Account Binding ----
  //
  // There is no route here. Linking is `POST /auth/link-line`, and unlinking is
  // `DELETE /auth/unlink-line` — see auth.service.ts and LineLinkPage.tsx.
  //
  // `bind-line` / `unbind-line` used to sit here and wrote `Employee.lineUserId` straight from the
  // request body. Nothing ever called them (no screen in web/, mobile/ or booking/), and they did
  // none of the three things the auth path does: no one-shot `purpose: 'line-link'` token, no
  // verification of LINE's signed id token, and no clearing of the same id off another employee —
  // so two employees could end up bound to one LINE account, each with the staff rich menu pushed
  // to it. Two rules deciding one thing, and the weaker one unguarded. Removed 2026-11-03.
}
