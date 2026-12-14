import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Ip,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { PhotoPhase } from '@prisma/client';
import { VisitService } from './visit.service';
import { VisitWorkflowService } from './visit-workflow.service';
import { ComplianceReminderService } from './compliance-reminder.service';
import {
  CallConfirmDto,
  CallTextNextActionDto,
  CallTextUnableDto,
  CancelPlanDto,
  CheckinDto,
  CreatePlanDto,
  FollowUpDto,
  ReportDto,
  RescheduleDto,
  SetCommunicationDto,
  UnableToCheckinDto,
  UpdatePlanInfoDto,
  UpdatePlanStatusDto,
} from './dto/visit.dto';
import { Roles } from '../auth/guards';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { TaskService } from '../task/task.service';
import { LineService } from '../notification/line.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

/**
 * Visits are internal. 39 of the 44 routes below carry no `@Roles`, and `RolesGuard` returns true
 * when a handler requires none, so until this guard an EXTERNAL `agency_user` login could reach any
 * of them — `GET plans/:id` returns the agency, the employee, the attendees, the check-in photos,
 * the report and the work photos by id alone. Nothing in the API is built for `agency_user` (no
 * controller references it, there is no agency portal module), so refusing them here cannot break a
 * feature; the guard only ever refuses external accounts and grants nothing. See visit-access.ts.
 */
@UseGuards(InternalOnlyGuard)
@InternalSection('Visits')
@Controller('visits')
export class VisitController {
  constructor(
    private service: VisitService,
    private taskService: TaskService,
    private line: LineService,
    private prisma: PrismaService,
    private workflowSvc: VisitWorkflowService,
    private complianceReminder: ComplianceReminderService,
    // History drawer (owner, 2026-12-01): the two admin maintenance routes below write here.
    @Optional() private audit?: AuditService,
  ) {}

  // ---- Plans ----
  // Sales added (#PHASE1-my-day): self-scope to their own employeeId is enforced inside
  // VisitService.createPlan() — never trust dto.employeeId for this role. Bulk stays admin/closer only.
  @Roles('admin', 'closer', 'sales')
  @Post('plans')
  createPlan(@CurrentUser() user: RequestUser, @Body() dto: CreatePlanDto) {
    return this.service.createPlan(dto, user);
  }

  // ลบแผน — เฉพาะ Agency Support Manager ขึ้นไป (manager/super_admin/admin หรือ position=agency_support_manager)
  // ลบได้ทั้งแผนของ closer และ sales (permission เช็คใน service ตาม role + position)
  @Delete('plans/:id')
  deletePlan(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.deletePlan(user, id);
  }

  // ⚠️ Admin only — reset "Day 1": ลบ VisitPlan ทั้งหมด (cascade checkin/photo/report/work-photo/POSM/model txn)
  // scope=field → ลบกิจกรรมภาคสนามทั้งหมดเพิ่ม: Agency Matrix marks + Office/Walk-in visits + Follow-up tasks
  // (ไม่แตะ Agency, Customer/Lead, Booking, Deposit). ต้องส่ง ?confirm=RESET_ALL กันยิงพลาด
  @Roles('admin', 'manager', 'super_admin')
  @Post('plans/reset-all')
  async resetAllPlans(@Query('confirm') confirm?: string, @Query('scope') scope?: string, @CurrentUser() user?: RequestUser) {
    if (confirm !== 'RESET_ALL') {
      throw new BadRequestException('Send ?confirm=RESET_ALL to confirm deleting all VisitPlans + site visits');
    }
    const result: Record<string, number | string | boolean> = { ok: true, scope: scope ?? 'plans' };
    result.plansBefore = await this.prisma.visitPlan.count();

    if (scope === 'field') {
      // Extra field-activity tables (no FK to VisitPlan) — clear before plans
      result.deletedFollowUps = (await this.prisma.followUpTask.deleteMany({}).catch(() => ({ count: 0 }))).count;
      result.deletedMatrixMarks = (await this.prisma.agencyActivityMark.deleteMany({}).catch(() => ({ count: 0 }))).count;
      result.deletedOfficeVisits = (await this.prisma.officeVisit.deleteMany({}).catch(() => ({ count: 0 }))).count;
      // Appointments (showroom/site-visit) — MeetingReport cascades on delete
      result.deletedAppointments = (await this.prisma.appointment.deleteMany({}).catch(() => ({ count: 0 }))).count;
    }

    result.deletedPlans = (await this.prisma.visitPlan.deleteMany({})).count;
    // The most destructive action in the module: who did it and what it removed, as counts.
    if (user?.id) void this.audit?.log(user.id, 'delete', 'visit_plan', undefined, { via: 'reset_all', ...result })?.catch(() => {});
    return result;
  }

  /**
   * What laying several agencies out over several days would produce. Writes nothing.
   *
   * Declared ABOVE `plans/bulk` and every `plans/:id/...` route: Nest matches in declaration
   * order, and a literal path placed after a parameterised one is a route that never runs.
   * The same roles as the create it previews - a preview somebody could not then save would be a
   * button that leads nowhere.
   *
   * Sales since 2026-12-12: the Agencies page's "Create Visit Plans" is a sales screen, and it now
   * spreads the chosen agencies over days through these routes. What a seller may name is the same
   * as for one plan (`POST plans`, open to sales): themselves, or the team they lead - the service
   * checks it with the same scope, so this adds a way of planning, not a person to plan for.
   */
  @Roles('admin', 'closer', 'sales')
  @Post('plans/bulk/preview')
  previewBulkPlans(@CurrentUser() user: RequestUser, @Body() dto: { employeeId?: string; startDate?: string; perDay?: number | null; agencyIds?: string[]; skipWeekends?: boolean }) {
    return this.service.previewSpread(dto, user);
  }

  @Roles('admin', 'closer', 'sales')
  @Post('plans/bulk')
  bulkCreatePlans(@CurrentUser() user: RequestUser, @Body() dto: { agencyIds: string[]; employeeId: string; planDate: string; actionType?: string; requestDetails?: string; priority?: string; note?: string; items?: unknown[]; attendeeIds?: unknown }) {
    // the name is for the one summary the chosen people are sent (2026-12-12)
    return this.service.bulkCreate(dto, user.id, user.name, user);
  }

  @Get('plans')
  listPlans(
    @CurrentUser() user: RequestUser,
    @Query('date') date?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
    /** Several people at once, comma separated (owner, 2026-10-02). Scoping is unchanged. */
    @Query('employeeIds') employeeIds?: string,
    @Query('actionType') actionType?: string,
    @Query('status') status?: string,
  ) {
    const ids = (employeeIds ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20);
    return this.service.listPlans(user, { date, from, to, employeeId, employeeIds: ids, actionType, status });
  }

  @Get('plans/:id')
  getPlan(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.getPlan(user, id);
  }

  /** The follow-up set on this activity's report, and the one this activity itself is (owner, 2026-12-08). */
  @Get('plans/:id/follow-up')
  followUpOf(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.followUpOf(user, id);
  }

  // #routine-visit-redesign — Plan stage: edit Purpose/Planning Notes on an existing plan.
  @Patch('plans/:id/plan-info')
  updatePlanInfo(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: UpdatePlanInfoDto) {
    return this.service.updatePlanInfo(user, id, dto);
  }

  @Patch('plans/:id/status')
  updateStatus(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: UpdatePlanStatusDto,
  ) {
    return this.service.updateStatus(user, id, dto);
  }

  // #routine-visit-redesign — Unable to Check-in: mandatory-reason branch, routes to Next Action.
  @Post('plans/:id/unable-to-checkin')
  unableToCheckin(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: UnableToCheckinDto) {
    return this.workflowSvc.unableToCheckin(user, id, dto.reason);
  }

  // #visit-agency-redesign — Cancel Plan: mandatory-reason cancellation before check-in (preserves
  // the record, marks the Matrix Plan cell ✕). Replaces silent deletion of a planned Visit Agency.
  @Post('plans/:id/cancel-plan')
  cancelPlan(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: CancelPlanDto) {
    return this.service.cancelPlan(user, id, dto.reason);
  }

  // #call-text-redesign — Call / Text workflow actions (all ownership-checked inside the service).
  @Post('plans/:id/communication')
  setCommunication(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: SetCommunicationDto) {
    return this.service.setCommunication(user, id, dto);
  }

  @Post('plans/:id/call-text-unable')
  callTextUnable(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: CallTextUnableDto) {
    return this.service.callTextUnable(user, id, dto.reason);
  }

  @Post('plans/:id/call-text-next-action')
  callTextNextAction(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: CallTextNextActionDto) {
    return this.service.callTextNextAction(user, id, dto.type, dto.at, dto.time);
  }

  // ---- Check-in ----
  @Post('plans/:id/checkin')
  checkin(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: CheckinDto,
    @Ip() ip: string,
    @Headers('user-agent') ua: string,
  ) {
    return this.service.checkin(user, id, dto, { ip, userAgent: ua });
  }

  // ---- เลื่อนการเข้าพบ (พร้อมเหตุผล) ----
  @Post('plans/:id/reschedule')
  reschedule(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: RescheduleDto,
  ) {
    return this.service.reschedule(user, id, dto);
  }

  // ---- อัปโหลดรูปการทำงาน (ไม่ต้อง check-in) ----
  @Post('plans/:id/work-photos')
  @UseInterceptors(
    FileInterceptor('photo', {
      storage: memoryStorage(),
      limits: { fileSize: 8 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => cb(null, /^image\//.test(file.mimetype)),
    }),
  )
  addWorkPhoto(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('caption') caption?: string,
    @Body('latitude') latitude?: string,
    @Body('longitude') longitude?: string,
  ) {
    if (!file) throw new BadRequestException('Please attach an image');
    return this.service.addWorkPhoto(user, id, file, caption, {
      latitude: latitude ? Number(latitude) : undefined,
      longitude: longitude ? Number(longitude) : undefined,
    });
  }

  // ---- Guided workflow (stepper / checklist / outcome / next action) ----
  // #PHASE3A — top-level path (not nested under plans/) so it can never collide with plans/:id or
  // plans/:id/workflow route matching; same top-level convention as workflow-board/workflow-kpi below.
  @Get('workflow-templates')
  listWorkflowTemplates() {
    return this.workflowSvc.listTemplates();
  }

  @Get('plans/:id/workflow')
  workflow(@Param('id') id: string) {
    return this.workflowSvc.progress(id);
  }

  /**
   * Settle Visit Agency plans that finished their workflow but kept the status `pending`.
   *
   * Needed once, for plans already in that state: from now on every step settles the plan as it
   * goes, but a plan that is already finished will never have another step touched, so nothing
   * would ever come back for it. Manager-triggered rather than run at boot, so the count is seen
   * by a person. Safe to run twice: it only ever moves a live plan whose steps are all done.
   */
  @Post('workflow-settle-stuck')
  @Roles('admin', 'manager')
  async settleStuck(@CurrentUser() user?: RequestUser) {
    const res = await this.workflowSvc.settleStuck();
    if (user?.id) {
      void this.audit?.log(user.id, 'update', 'visit_plan', undefined, {
        via: 'settle_stuck', changes: ['status'], scanned: res.scanned, settled: res.settled,
      })?.catch(() => {});
    }
    return res;
  }

  @Patch('plans/:id/workflow/checklist')
  setChecklist(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Record<string, boolean>) {
    return this.workflowSvc.setChecklist(user, id, body ?? {});
  }

  @Patch('plans/:id/workflow/outcome')
  setOutcome(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { outcome: string; note?: string }) {
    return this.workflowSvc.setOutcome(user, id, body?.outcome, body?.note);
  }

  @Patch('plans/:id/workflow/next-action')
  setNextAction(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { type: string; at?: string; time?: string }) {
    return this.workflowSvc.setNextAction(user, id, body?.type, body?.at, body?.time);
  }

  /**
   * เลือก workflow template (routine_visit | onboarding | call_followup | bring_customer | training)
   * and the report types of common/report-types.ts. `callOrText` goes with call_appointment only.
   */
  @Patch('plans/:id/workflow/template')
  setTemplate(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { template: string; callOrText?: string }) {
    return this.workflowSvc.setTemplate(user, id, body?.template, body?.callOrText);
  }

  /** ติ๊ก step ที่ต้องทำเอง (Agreement / Unit Viewing / Certificate ...) */
  @Patch('plans/:id/workflow/step')
  toggleStep(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { step: string; done: boolean }) {
    return this.workflowSvc.toggleStep(user, id, body?.step, !!body?.done);
  }

  /** Manager board — who is on which step today */
  @Roles('admin', 'manager', 'super_admin', 'closer')
  @Get('workflow-board')
  async workflowBoard(@CurrentUser() user: RequestUser, @Query('date') date?: string) {
    // a closer sees their own board, or their team's if they lead one (2026-12-10)
    return this.workflowSvc.managerBoard(date, await this.service.boardScope(user));
  }

  /** KPI dashboard — 8 ตัวชี้วัด */
  @Roles('admin', 'manager', 'super_admin', 'closer')
  @Get('workflow-kpi')
  workflowKpi(@Query('from') from?: string, @Query('to') to?: string) {
    return this.workflowSvc.kpi(from, to);
  }

  // ---- Check-out ----
  @Post('checkins/:checkinId/checkout')
  async checkout(@CurrentUser() user: RequestUser, @Param('checkinId') checkinId: string) {
    // Gate เต็ม (Mandatory Report — เฟส 1) อยู่ใน service.checkout() แล้ว
    // ครอบคลุม Conversation + Summary/Result/Next Action/Photo/GPS พร้อม missing list
    const result = await this.service.checkout(user, checkinId);
    if (result.visitPlanId) {
      this.service.getPlanById(result.visitPlanId).then(async (plan) => {
        if (!plan) return;
        const ag = await this.prisma.agency.findUnique({ where: { id: plan.agencyId }, select: { automationPaused: true } });
        // 1. Auto-create follow-up task (always, even if paused) - unless the report already set a
        // follow-up with its own task (2026-12-08): two tasks for one follow-up
        if (!(await this.service.hasFollowUp(plan.id))) {
          this.taskService.autoCreateAfterVisit(plan.id, plan.employeeId, plan.agencyId).catch(() => {});
        }
        // 2. LINE thank-you — skip if automation paused
        if (!ag?.automationPaused) {
          this.service.sendThankYouReminder(plan.id, plan.employeeId, plan.agencyId, this.line).catch(() => {});
        }
      }).catch(() => {});
    }
    return result;
  }

  // ---- Site Visit Report Dashboard ----
  @Get('report-dashboard')
  reportDashboard(@CurrentUser() user: RequestUser, @Query('date') date?: string) {
    return this.service.reportDashboard(user, date);
  }

  // ---- Site Visit Report List ----
  @Get('report')
  getReportList(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('date') date?: string,
    @Query('employeeId') employeeId?: string,
    @Query('agencyId') agencyId?: string,
    @Query('status') status?: string,
    @Query('province') province?: string,
    @Query('agencyLevel') agencyLevel?: string,
    @Query('agencyType') agencyType?: string,
    @Query('closerId') closerId?: string,
    @Query('workflowTemplate') workflowTemplate?: string,
  ) {
    return this.service.getReportList(user, { from, to, date, employeeId, agencyId, status, province, agencyLevel, agencyType, closerId, workflowTemplate });
  }

  // ---- AI Insight ----
  @Get('plans/:id/ai-insight')
  getAiInsight(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.getAiInsight(user, id);
  }

  // ---- Smart Replacement — ร้านทดแทนใกล้เคียงเมื่อ reschedule ----
  @Get('plans/:id/suggestions')
  getSuggestions(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.getSuggestions(user, id, limit ? Number(limit) : 10);
  }

  // ---- Call Confirm — บันทึกผลโทรยืนยันนัดหมาย ----
  @Post('plans/:id/call-confirm')
  callConfirm(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: CallConfirmDto,
  ) {
    return this.service.callConfirm(user, id, dto);
  }

  // ---- ผู้เข้าพบ ----
  @Patch('checkins/:checkinId/contact')
  setContact(
    @CurrentUser() user: RequestUser,
    @Param('checkinId') checkinId: string,
    @Body() dto: { contactName?: string; contactPosition?: string; contactPhone?: string },
  ) {
    return this.service.setContact(user, checkinId, dto);
  }

  // ---- Follow-up tasks ----
  @Post('plans/:id/followups')
  createFollowUp(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: FollowUpDto,
  ) {
    return this.service.createFollowUp(user, id, dto);
  }

  @Get('plans/:id/followups')
  listFollowUps(@Param('id') id: string) {
    return this.service.listFollowUps(id);
  }

  @Patch('followups/:taskId/toggle')
  toggleFollowUp(@CurrentUser() user: RequestUser, @Param('taskId') taskId: string) {
    return this.service.toggleFollowUp(user, taskId);
  }

  // ---- Photo upload (multipart) ----
  @Post('checkins/:checkinId/photos')
  @UseInterceptors(
    FileInterceptor('photo', {
      // เก็บใน memory แล้วส่งต่อให้ StorageService (GCS หรือ local) จัดการ
      storage: memoryStorage(),
      limits: { fileSize: 8 * 1024 * 1024 }, // 8MB
      fileFilter: (_req, file, cb) =>
        cb(null, /^image\//.test(file.mimetype)),
    }),
  )
  addPhoto(
    @CurrentUser() user: RequestUser,
    @Param('checkinId') checkinId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('phase') phase?: string,
    @Body('latitude') latitude?: string,
    @Body('longitude') longitude?: string,
  ) {
    if (!file) throw new BadRequestException('Please attach an image');
    const valid = ['before', 'during', 'after', 'office', 'activity', 'material', 'selfie'];
    const ph: PhotoPhase = (valid.includes(phase as string) ? phase : 'during') as PhotoPhase;
    return this.service.addPhoto(user, checkinId, file, ph, {
      latitude: latitude ? Number(latitude) : undefined,
      longitude: longitude ? Number(longitude) : undefined,
    });
  }

  // ---- Report ----
  @Post('plans/:id/report')
  submitReport(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: ReportDto,
  ) {
    return this.service.submitReport(user, id, dto);
  }

  // สถานะความครบของ report (mandatory gate) — UI ใช้โชว์ว่าขาดอะไร + ปิดปุ่ม Complete
  @Get('plans/:id/report-status')
  reportStatus(@Param('id') id: string) {
    return this.service.reportStatus(id);
  }

  // ── Compliance (เฟส 2) ──
  @Get('compliance')
  compliance(@CurrentUser() user: RequestUser, @Query('employeeId') employeeId?: string) {
    return this.service.complianceForUser(user, employeeId);
  }

  @Get('pending-reports')
  pendingReports(@CurrentUser() user: RequestUser, @Query('employeeId') employeeId?: string) {
    return this.service.pendingReportsForUser(user, employeeId);
  }

  /**
   * The rows behind the "Pending Reports" figure on the Visit Summary dashboard.
   *
   * MUST stay above nothing in particular — there is no `:id` route on this controller to be
   * swallowed by — but it is deliberately a SEPARATE path from `pending-reports` above, which
   * answers for one employee. This one answers for everybody the caller may see, which is the
   * set the figure counts. Same function, so the card and this list cannot disagree.
   */
  @Get('pending-reports/visible')
  pendingReportsVisible(@CurrentUser() user: RequestUser) {
    return this.service.pendingReportsVisible(user);
  }

  /** The people behind the "No Plan Today" figure — the same list that figure is counted from. */
  @Get('no-plan-today/visible')
  noPlanTodayVisible(@CurrentUser() user: RequestUser, @Query('date') date?: string) {
    return this.service.noPlanTodayVisible(user, date);
  }

  /** The visits behind the "Plans w/o Report" figure — same breakdown that figure is counted from. */
  @Get('plans-without-report/visible')
  plansWithoutReportVisible(@CurrentUser() user: RequestUser, @Query('date') date?: string) {
    return this.service.plansWithoutReportVisible(user, date);
  }

  /** The rows behind "Today's Plan" — every plan for the day, visited or not. */
  @Get('today-plans/visible')
  todayPlansVisible(@CurrentUser() user: RequestUser, @Query('date') date?: string) {
    return this.service.todayPlansVisible(user, date);
  }

  /** The rows behind "Completed" — visited today with the report finished. */
  @Get('completed-visits/visible')
  completedVisitsVisible(@CurrentUser() user: RequestUser, @Query('date') date?: string) {
    return this.service.completedVisitsVisible(user, date);
  }

  // Dry-run ของ notification rules (เฟส 3) — ดูว่าจะแจ้งใครบ้างโดยไม่ส่งจริง
  @Get('compliance-preview')
  @Roles('manager', 'super_admin', 'admin')
  compliancePreview() {
    return this.complianceReminder.preview();
  }

  // ── เฟส 4 — Visit Summary Report + Dashboard KPI ──
  @Get('summary-report')
  summaryReport(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
    @Query('agencyId') agencyId?: string,
    @Query('result') result?: string,
    @Query('q') q?: string,
  ) {
    return this.service.summaryReport(user, { from, to, employeeId, agencyId, result, q });
  }

  @Get('compliance-kpi')
  complianceKpi(@CurrentUser() user: RequestUser, @Query('date') date?: string) {
    return this.service.complianceKpi(user, date);
  }
}
