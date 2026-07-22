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

// แคตตาล็อกการแจ้งเตือนอัตโนมัติ (scheduled) ทั้งหมดในระบบ — สำหรับแสดงในหน้า Notification Center
const SCHEDULED_CATALOG = [
  // Smart digests (ตั้งค่าเปิด/ปิดได้ในการ์ดด้านบน)
  { key: 'daily_brief', category: 'Daily Digest', label: 'Morning Brief', time: '08:00', days: 'Mon–Sat', channels: ['In-App', 'LINE'], to: 'Sales · Closer · Manager', description: "Today's tasks & overdue summary", control: 'Configurable' },
  { key: 'midday', category: 'Daily Digest', label: 'Midday Update', time: '12:00', days: 'Mon–Sat', channels: ['LINE'], to: 'Sales · Closer · Manager', description: 'Pending tasks at midday', control: 'Configurable' },
  { key: 'afternoon', category: 'Daily Digest', label: 'Afternoon Update', time: '16:00', days: 'Mon–Sat', channels: ['LINE'], to: 'Sales · Closer · Manager', description: 'Remaining tasks before end of day', control: 'Configurable' },
  { key: 'evening', category: 'Daily Digest', label: 'Evening Summary', time: '18:00', days: 'Mon–Sat', channels: ['LINE'], to: 'Sales · Closer · Manager', description: 'End-of-day performance summary', control: 'Configurable' },
  // Daily Planning Compliance (ตั้งค่าใน Settings → Daily Planning Compliance)
  { key: 'dpc_l1', category: 'Planning Compliance', label: 'Daily Planning · L1 Notify Sales', time: '07:30', days: 'Daily', channels: ['In-App', 'LINE'], to: 'Sales · Closer', description: 'Below minimum activities today → remind the user', control: 'Settings toggle' },
  { key: 'dpc_l2', category: 'Planning Compliance', label: 'Daily Planning · L2 Notify Manager', time: '07:45', days: 'Daily', channels: ['In-App', 'LINE'], to: 'Manager', description: 'List of users below target', control: 'Settings toggle' },
  { key: 'dpc_l3', category: 'Planning Compliance', label: 'Daily Planning · L3 Re-alert', time: '08:00', days: 'Daily', channels: ['In-App', 'LINE'], to: 'Manager', description: 'Still below target → re-alert', control: 'Settings toggle' },
  // Visit compliance (env VISIT_COMPLIANCE_REMINDERS)
  { key: 'visit_no_plan', category: 'Visit Compliance', label: 'No Plan Reminder', time: '09:00', days: 'Daily', channels: ['In-App'], to: 'Sales', description: 'Sales has no visit plan today', control: 'Env' },
  { key: 'visit_escalate', category: 'Visit Compliance', label: 'Escalate No Plan', time: '10:00', days: 'Daily', channels: ['In-App'], to: 'Manager', description: 'Escalate sales with no plan', control: 'Env' },
  { key: 'visit_sla', category: 'Visit Compliance', label: 'Pending Reports (SLA)', time: '14:00', days: 'Daily', channels: ['In-App'], to: 'Manager', description: 'Reports pending over SLA', control: 'Env' },
  // Deals
  { key: 'deal_digest', category: 'Deals', label: 'Deals to Follow Up', time: '08:05', days: 'Daily', channels: ['In-App'], to: 'Deal owner', description: 'Overdue & stale deals per owner', control: 'Always on' },
  // Plan adherence
  { key: 'plan_reminder', category: 'Plan Adherence', label: 'Plan Reminder', time: '17:00', days: 'Daily', channels: ['In-App', 'LINE'], to: 'Sales', description: 'Planned visit not executed yet', control: 'Always on' },
  { key: 'plan_escalation', category: 'Plan Adherence', label: 'Plan Escalation', time: '17:30', days: 'Daily', channels: ['In-App', 'LINE'], to: 'Manager', description: 'Escalate unexecuted plans', control: 'Always on' },
  // Reminders
  { key: 'contract_expiry', category: 'Reminders', label: 'Contract Expiry Alert', time: '08:15', days: 'Daily', channels: ['In-App'], to: 'Owner · Manager', description: 'Agency agreement expiring soon', control: 'Always on' },
  { key: 'no_visit_30', category: 'Reminders', label: 'No Visit in 30 Days', time: '08:00', days: 'Daily', channels: ['In-App'], to: 'Owner', description: 'Agency not visited for 30 days', control: 'Always on' },
  { key: 'no_sales_60', category: 'Reminders', label: 'No Sales in 60 Days', time: '08:30', days: 'Daily', channels: ['In-App'], to: 'Owner', description: 'Agency with no sales for 60 days', control: 'Always on' },
  { key: 'confirm_tomorrow', category: 'Reminders', label: 'Confirm Appointment (T-1d/2h/30m)', time: 'every 15 min', days: 'Daily', channels: ['In-App', 'LINE'], to: 'Sales', description: 'Confirm upcoming appointment', control: 'Always on' },
  // Company-wide push (env NOTIFY_ENABLED)
  { key: 'daily_schedule', category: 'Daily Push', label: 'Daily Schedule Push', time: '08:00', days: 'Daily', channels: ['LINE', 'In-App'], to: 'Sales', description: "Today's plan pushed to LINE", control: 'Env' },
  { key: 'tomorrow_plans', category: 'Daily Push', label: "Tomorrow's Plans", time: '19:00', days: 'Daily', channels: ['LINE', 'In-App'], to: 'Sales', description: 'Preview tomorrow plans', control: 'Env' },
  { key: 'underplanned', category: 'Daily Push', label: 'Underplanned Warning (<3)', time: '19:30', days: 'Daily', channels: ['LINE', 'In-App'], to: 'Sales', description: 'Fewer than 3 plans for tomorrow', control: 'Env' },
];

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

  // แคตตาล็อกการแจ้งเตือนอัตโนมัติทั้งหมดในระบบ (read-only) — แสดงในหน้า Notification Center
  @Get('scheduled-catalog')
  scheduledCatalog() {
    return SCHEDULED_CATALOG;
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
