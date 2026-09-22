import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { canManageNotifications } from '../notification-outbox/channels';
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
  { key: 'daily_brief', category: 'Daily Digest', label: 'Morning Brief', time: '08:00', days: 'Mon–Sat', channels: ['In-App', 'LINE'], to: 'Sales · Closer · Manager', description: "Today's tasks & overdue summary", control: 'Editable', sample: '📋 Good morning, John!\nToday you have 5 tasks (2 overdue).\n👉 Open My Day' },
  { key: 'midday', category: 'Daily Digest', label: 'Midday Update', time: '12:00', days: 'Mon–Sat', channels: ['LINE'], to: 'Sales · Closer · Manager', description: 'Pending tasks at midday', control: 'Editable', sample: '☀️ Midday check-in\nYou still have 3 tasks pending. Keep it up!' },
  { key: 'afternoon', category: 'Daily Digest', label: 'Afternoon Update', time: '16:00', days: 'Mon–Sat', channels: ['LINE'], to: 'Sales · Closer · Manager', description: 'Remaining tasks before end of day', control: 'Editable', sample: '🌤️ Afternoon update\n2 tasks left before end of day.' },
  { key: 'evening', category: 'Daily Digest', label: 'Evening Summary', time: '18:00', days: 'Mon–Sat', channels: ['LINE'], to: 'Sales · Closer · Manager', description: 'End-of-day performance summary', control: 'Editable', sample: '🌙 Evening summary\nCompleted 4/5 tasks · 1 overdue. Great work today!' },
  // Daily Planning Compliance
  { key: 'dpc_l1', category: 'Planning Compliance', label: 'Daily Planning · L1 Notify Sales', time: '07:30', days: 'Daily', channels: ['In-App', 'LINE'], to: 'Sales · Closer', description: 'Below minimum activities today → remind the user', control: 'Editable', sample: '⚠ Daily Planning Reminder\nYou currently have only 1 planned activity for today.\nMinimum required: 3\nManagement has been notified.' },
  { key: 'dpc_l2', category: 'Planning Compliance', label: 'Daily Planning · L2 Notify Manager', time: '07:45', days: 'Daily', channels: ['In-App', 'LINE'], to: 'Manager', description: 'List of users below target', control: 'Editable', sample: '⚠ Daily Activity Alert\nUsers below target today:\n• John (1 Activity)\n• David (2 Activities)\n• Joy (0 Activities)\nPlease review and follow up.' },
  { key: 'dpc_l3', category: 'Planning Compliance', label: 'Daily Planning · L3 Re-alert', time: '08:00', days: 'Daily', channels: ['In-App', 'LINE'], to: 'Manager', description: 'Still below target → re-alert', control: 'Editable', sample: '🔴 Daily Activity Alert (Escalation)\nStill below target:\n• John (1 Activity)\nPlease review and follow up.' },
  // Visit compliance
  { key: 'visit_no_plan', category: 'Visit Compliance', label: 'No Plan Reminder', time: '09:00', days: 'Daily', channels: ['In-App'], to: 'Sales', description: 'Sales has no visit plan today', control: 'Editable', sample: "📋 No plan created today\nYou have not created today's plan. Please create your visit plan." },
  { key: 'visit_escalate', category: 'Visit Compliance', label: 'Escalate No Plan', time: '10:00', days: 'Daily', channels: ['In-App'], to: 'Manager', description: 'Escalate sales with no plan', control: 'Editable', sample: "⚠️ Sales has no plan today\nJohn has not created today's plan." },
  { key: 'visit_sla', category: 'Visit Compliance', label: 'Pending Reports (SLA)', time: '14:00', days: 'Daily', channels: ['In-App'], to: 'Manager', description: 'Reports pending over SLA', control: 'Editable', sample: '🔴 Reports over SLA\nJohn still has 2 pending report(s).' },
  // Deals
  { key: 'deal_digest', category: 'Deals', label: 'Deals to Follow Up', time: '08:05', days: 'Daily', channels: ['In-App'], to: 'Deal owner', description: 'Overdue & stale deals per owner', control: 'Editable', sample: '📊 Deals to follow up today\noverdue 3 · stale >14d 5' },
  // Plan adherence
  { key: 'plan_reminder', category: 'Plan Adherence', label: 'Plan Reminder', time: '17:00', days: 'Daily', channels: ['In-App', 'LINE'], to: 'Sales', description: 'Planned visit not executed yet', control: 'Editable', sample: '🔔 Plan Reminder\nYou planned to visit ABC Agency today but have not checked in yet.' },
  { key: 'plan_escalation', category: 'Plan Adherence', label: 'Plan Escalation', time: '17:30', days: 'Daily', channels: ['In-App', 'LINE'], to: 'Manager', description: 'Escalate unexecuted plans', control: 'Editable', sample: '🔴 Plan Escalation\nJohn has 2 unexecuted visit plans today.' },
  // Reminders
  { key: 'contract_expiry', category: 'Reminders', label: 'Contract Expiry Alert', time: '08:15', days: 'Daily', channels: ['In-App'], to: 'Owner · Manager', description: 'Agency agreement expiring soon', control: 'Editable', sample: '⚠️ Contract expiring soon!\nContract for ABC Agency expires in 7 day(s).' },
  { key: 'daily_reminders', category: 'Reminders', label: 'Daily Reminders (No visit / No sales)', time: '08:00', days: 'Daily', channels: ['In-App'], to: 'Owner', description: 'No visit 30d / no sales 60d / no follow-up', control: 'Editable', sample: '📍 No visit in 30 days\nABC Agency has not been visited in 30 days.\n💰 No sales in 60 days\nXYZ Realty has had no sales in 60 days.' },
  { key: 'pr_morning', category: 'Reminders', label: 'PR Morning Alert', time: '08:30', days: 'Daily', channels: ['In-App', 'LINE'], to: 'PR owner', description: 'Open/overdue PRs each morning', control: 'Editable', sample: '📋 PR Tracking summary — 21 Jul\n🔓 Open PRs: 4\n⚠️ Overdue: 1\n📌 Pending: PR-0012 (5d)' },
  { key: 'confirm_appointment', category: 'Reminders', label: 'Confirm Appointment (T-1d/2h/30m)', time: 'every 15 min', days: 'Daily', channels: ['In-App', 'LINE'], to: 'Sales', description: 'Confirm upcoming appointment', control: 'Editable', sample: '📞 Confirmation call needed\nConfirm appointment with ABC Agency (092-988-3686).' },
  // Daily push
  { key: 'notif_daily', category: 'Daily Push', label: 'Daily Schedule Push', time: '08:00', days: 'Daily', channels: ['LINE', 'In-App'], to: 'Sales', description: "Today's plan pushed to LINE", control: 'Editable', sample: '🔔 Today\'s schedule\nJohn, you have 3 agency visits today:\n1. ABC Agency\n2. XYZ Realty\n3. Best Homes' },
  { key: 'notif_summary', category: 'Daily Push', label: 'Evening Summary', time: '18:00', days: 'Daily', channels: ['LINE', 'In-App'], to: 'Sales · Manager', description: 'End-of-day org summary', control: 'Editable', sample: '🌙 Daily Summary 21 Jul: Visits 4/5\nMissing Check-in 1 · Overdue 2' },
  { key: 'notif_tomorrow', category: 'Daily Push', label: "Tomorrow's Plans", time: '19:00', days: 'Daily', channels: ['LINE', 'In-App'], to: 'Sales', description: 'Preview tomorrow plans', control: 'Editable', sample: '🔔 Advance Reminder — Tomorrow (22 Jul)\nYou have 3 agency visits scheduled\n1. ABC Agency\n2. XYZ Realty\n3. Best Homes' },
  { key: 'notif_underplanned', category: 'Daily Push', label: 'Underplanned Warning (<3)', time: '19:30', days: 'Daily', channels: ['LINE', 'In-App'], to: 'Sales', description: 'Fewer than 3 plans for tomorrow', control: 'Editable', sample: '⚠️ Schedule reminder for tomorrow (22 Jul)\nJohn — currently has 1/3 plans\nPlease schedule at least 3 plans/day 🙏' },
  // Scheduled reminders — ran with no switch until 2026-09-22 (SmartNotificationService, scheduled-jobs.ts).
  // Each person can also turn these off for themselves in Notification Settings → Scheduled reminders.
  { key: 'pr_due_soon', category: 'Scheduled Reminders', label: 'PR Due in 3 Days', time: '08:15', days: 'Mon–Sat', channels: ['LINE'], to: 'PR owner', description: 'A PR is due in 3 days', control: 'Editable', sample: '⏳ PR Due Soon\nPR-0012: Brochures for Q4\nDue date: 2026-09-25' },
  { key: 'pr_escalation', category: 'Scheduled Reminders', label: 'PR Escalation', time: '08:30', days: 'Mon–Sat', channels: ['LINE'], to: 'PR owner · Closer (7d) · Admin (14d)', description: 'Open PRs; team closers after 7 days, admins after 14', control: 'Editable', sample: '📌 PR Reminder\nJohn\nYou have 3 open PRs\n• PR-0012\n• PR-0014\n• PR-0015\nPlease update the status' },
  { key: 'five_day_alert', category: 'Scheduled Reminders', label: '5-Day Plan Alert', time: '08:35', days: 'Mon–Sat', channels: ['LINE'], to: 'Manager · Admin · Super admin · Closer', description: 'One message for the team: salespeople with plans still open after 5 days', control: 'Editable', sample: '⚠️ Plans pending over 5 days — 2 salespeople, 17 plans\n• Anna — 12 (oldest 2026-08-20)\n• Taisa — 5 (oldest 2026-08-25)' },
  { key: 'monthly_line_reminder', category: 'Scheduled Reminders', label: "This Week's Plan", time: '08:45', days: '1st, 8th, 15th, 22nd', channels: ['LINE'], to: 'Sales · Admin (summary)', description: "Each salesperson's plans for the next 7 days", control: 'Editable', sample: "📅 This Week's Plan (Sep 22 – Sep 29)\nJohn: 4 appointments\n• Tue, Sep 23 — ABC Agency" },
  { key: 'weekly_price_list', category: 'Scheduled Reminders', label: 'Weekly Price List', time: '09:00', days: 'Monday', channels: ['LINE'], to: 'Sales · Admin (summary)', description: 'Price list and booking links for the week', control: 'Editable', sample: '📋 Weekly Price List (Monday, September 22)\n🏠 Price List & Promotion: …\n📅 Book / Request Quote: …' },
  { key: 'weekly_email_alert', category: 'Scheduled Reminders', label: 'Weekly Pending-Plans Email', time: '09:05', days: 'Monday', channels: ['Email'], to: 'Admin · Super admin · Closer', description: 'Plans still open after 7 days, by salesperson', control: 'Editable', sample: '⚠️ Pending Plans Report — 17 items\nAnna 12 · Taisa 5' },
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

  // The company-wide switches: administrators and super admins (IT) only. Checked here as well as by
  // @Roles, because the global RolesGuard lets the manager role through every @Roles list.
  @Roles('admin', 'super_admin')
  @Patch('smart/settings/:notifType')
  updateSetting(@CurrentUser() user: RequestUser, @Param('notifType') notifType: string, @Body() dto: SettingPatchDto) {
    if (!canManageNotifications(user.role)) throw new ForbiddenException('Only an administrator can switch notifications on or off.');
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
