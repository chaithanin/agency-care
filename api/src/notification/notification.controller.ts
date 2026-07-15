import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { IsOptional, IsString, IsBoolean } from 'class-validator';
import { NotificationService } from './notification.service';
import { SmartNotificationService } from './smart-notification.service';
import { PlanEscalationService } from './plan-escalation.service';
import { LineService } from './line.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

class RunDto {
  @IsOptional()
  @IsString()
  date?: string;
}

class BindLineDto {
  @IsString()
  lineUserId!: string;
}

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
  ) {}

  /** โควตา LINE OA ที่เหลือ — ใช้เช็คเวลาแจ้งเตือนไม่เข้า (push ได้ 429) */
  @Roles('admin', 'manager', 'super_admin')
  @Get('line-quota')
  lineQuota() {
    return this.line.quota();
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

  @Get('my/unread-count')
  getUnreadCount(@CurrentUser() user: RequestUser) {
    return this.service.getUnreadCount(user.id);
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
  @Roles('admin')
  @Get('smart/settings')
  getSettings() {
    return this.smart.getSettings();
  }

  @Roles('admin')
  @Patch('smart/settings/:notifType')
  updateSetting(@Param('notifType') notifType: string, @Body() dto: SettingPatchDto) {
    return this.smart.updateSetting(notifType, dto);
  }

  // ---- Notification Templates ----
  @Roles('admin', 'closer')
  @Get('templates')
  listTemplates() {
    return this.smart.listTemplates();
  }

  @Roles('admin')
  @Post('templates')
  createTemplate(@Body() dto: TemplateDto) {
    return this.smart.createTemplate({
      name: dto.name ?? 'Untitled',
      event: dto.event ?? 'daily_brief',
      channels: dto.channels ?? [],
      subject: dto.subject,
      body: dto.body ?? '',
      isActive: dto.isActive,
    });
  }

  @Roles('admin')
  @Patch('templates/:id')
  updateTemplate(@Param('id') id: string, @Body() dto: TemplateDto) {
    return this.smart.updateTemplate(id, dto);
  }

  @Roles('admin')
  @Delete('templates/:id')
  deleteTemplate(@Param('id') id: string) {
    return this.smart.deleteTemplate(id);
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
  @Roles('admin')
  @Post('smart/send/:type')
  sendSmart(@Param('type') type: string, @Body() dto: RunDto) {
    return this.smart.sendTest(type as 'daily_brief' | 'midday' | 'afternoon' | 'evening', dto.date);
  }

  // ---- LINE Account Binding ----
  @Post('bind-line')
  async bindLine(@CurrentUser() user: RequestUser, @Body() dto: BindLineDto) {
    if (!user.employeeId) return { ok: false, message: 'Employee record not found' };
    await this.service.createInApp(user.id, 'LINE linked successfully', 'You will now receive notifications via LINE OA.', 'line_bind', '/profile');
    return this.smart.bindLine(user.employeeId, dto.lineUserId);
  }

  @Patch('unbind-line')
  unbindLine(@CurrentUser() user: RequestUser) {
    if (!user.employeeId) return { ok: false, message: 'Employee record not found' };
    return this.smart.unbindLine(user.employeeId);
  }
}
