import { Body, Controller, Delete, Get, Param, Post, Put, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { SchedulingService } from './scheduling.service';
import { Roles, ExportOnly } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

const toInt = (v?: string) => (v ? parseInt(v, 10) : undefined);

@Controller('scheduling')
export class SchedulingController {
  constructor(private service: SchedulingService) {}

  // ----- ผู้บริหาร/หัวหน้า -----
  @Roles('admin', 'closer')
  @Get('team-dashboard')
  teamDashboard(@Query('year') y?: string, @Query('month') m?: string) {
    return this.service.teamDashboard(toInt(y), toInt(m));
  }

  @Roles('admin', 'closer')
  @Get('coverage')
  coverage(@Query('year') y?: string, @Query('month') m?: string) {
    return this.service.coverageStatus(toInt(y), toInt(m));
  }

  @Roles('admin', 'closer')
  @Get('monthly-dashboard')
  monthlyDashboard(@Query('year') y?: string, @Query('month') m?: string) {
    return this.service.monthlyDashboard(toInt(y), toInt(m));
  }

  @Roles('admin', 'closer')
  @Get('live')
  live() {
    return this.service.liveStatus();
  }

  @Roles('admin', 'closer')
  @Get('calendar')
  calendar(@Query('year') y?: string, @Query('month') m?: string, @Query('employeeId') employeeId?: string, @CurrentUser('id') userId?: string) {
    return this.service.calendar(toInt(y), toInt(m), employeeId, userId);
  }

  @Roles('admin', 'closer')
  @Get('calendar-range')
  calendarRange(
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('employeeId') employeeId?: string,
    @CurrentUser('id') userId?: string,
  ) {
    return this.service.calendarRange(from, to, employeeId, userId);
  }

  // Sale Plan — resource grid staff × day
  @Get('sale-plan')
  salePlan(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    return this.service.salePlan(userId, role, from, to);
  }

  // แผน/กิจกรรมที่ค้างของเซล (ยังไม่เสร็จ) — สำหรับดึงมาลงช่องว่างในตาราง
  @Get('pending-plans')
  pendingPlans(@Query('employeeId') employeeId: string, @Query('agencyId') agencyId?: string) {
    return this.service.pendingPlans(employeeId, agencyId);
  }

  // ย้ายแผนที่ค้างมาลงวันที่ที่เลือก (reschedule)
  @Roles('admin', 'closer')
  @Post('plan/move')
  movePlan(@Body() body: { planId: string; date: string }, @CurrentUser('id') userId?: string) {
    return this.service.movePlan(body.planId, body.date, userId);
  }

  // Sale Plan → Excel ตามรูปแบบไฟล์ต้นฉบับ (1 sheet/เซล + ตารางปฏิทินระบายสี)
  @ExportOnly()
  @Get('sale-plan/export')
  async salePlanExport(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('from') from: string,
    @Query('to') to: string,
    @Res() res: Response,
  ) {
    const buf = await this.service.salePlanWorkbook(userId, role, from, to);
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    const ddmmyy = `${p(d.getDate())}${p(d.getMonth() + 1)}${String(d.getFullYear()).slice(-2)}`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="sale-plan-${ddmmyy}.xlsx"`);
    res.send(Buffer.from(buf as ArrayBuffer));
  }

  // วันหยุดราย user
  @Roles('admin', 'closer')
  @Get('holidays')
  listHolidays(@Query('employeeId') employeeId: string, @Query('year') y?: string, @Query('month') m?: string) {
    return this.service.listHolidays(employeeId, toInt(y), toInt(m));
  }

  @Roles('admin', 'closer')
  @Post('holidays/toggle')
  toggleHoliday(@Body() body: { employeeId: string; date: string }) {
    return this.service.toggleHoliday(body.employeeId, body.date);
  }

  @Roles('admin', 'closer')
  @Get('office')
  office(@Query('date') date?: string) {
    return this.service.officeStatus(date);
  }

  @Roles('admin', 'closer')
  @Get('new-agency')
  newAgency(@Query('year') y?: string, @Query('month') m?: string) {
    return this.service.newAgencyStatus(toInt(y), toInt(m));
  }

  @Roles('admin', 'closer')
  @Get('unmet')
  unmet(@Query('year') y?: string, @Query('month') m?: string) {
    return this.service.unmetAgencies(toInt(y), toInt(m));
  }

  /**
   * The narrow teams picker: id and name only.
   *
   * `GET teams` below returns every team WITH its member roster, so it stays admin/closer.
   * But a salesperson sending a help request has to choose which team to send it to, and
   * `RequestHelpDialog` was fetching that admin-only list and swallowing the 403 - the Team
   * dropdown was simply empty, with no message, for everybody who is not admin or closer.
   *
   * `@Roles()` (empty) overrides the class-level restriction, the same way `/employees/options`
   * and `/users/options` do, and it is the narrowest thing that answers "which team": no members,
   * no leader, no zone.
   */
  @Get('teams/options')
  @Roles()
  teamOptions() {
    return this.service.teamOptions();
  }

  @Roles('admin', 'closer')
  @Get('teams')
  teams() {
    return this.service.teams();
  }

  @Roles('admin', 'super_admin', 'manager', 'closer')
  @Post('teams')
  createTeam(@Body() body: { name: string; zone?: string; code?: string; leaderId?: string }) {
    return this.service.createTeam(body);
  }

  @Roles('admin', 'super_admin', 'manager', 'closer')
  @Put('teams/:id')
  updateTeam(@Param('id') id: string, @Body() body: { name?: string; zone?: string; leaderId?: string | null }) {
    return this.service.updateTeam(id, body);
  }

  @Roles('admin', 'super_admin', 'manager')
  @Delete('teams/:id')
  deleteTeam(@Param('id') id: string) {
    return this.service.deleteTeam(id);
  }

  @Roles('admin', 'closer')
  @Get('seller-performance')
  sellerPerformance(
    @Query('employeeId') employeeId?: string,
    @Query('year') y?: string,
    @Query('month') m?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    /**
     * Several sellers to compare, comma separated (owner, 2026-10-02). `employeeId` still chooses
     * the one whose own figures and week strip are shown, so an existing caller is unaffected.
     */
    @Query('employeeIds') employeeIds?: string,
    /** One agency every figure is narrowed to (2026-12-15, #47). */
    @Query('agencyId') agencyId?: string,
  ) {
    const ids = (employeeIds ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 12);
    return this.service.sellerPerformance(employeeId, toInt(y), toInt(m), from, to, ids, agencyId);
  }

  /**
   * The records behind one figure of a seller (2026-12-15, #46 / #47): `figure` = visits, new_agencies
   * or coverage (`bucket` = pass, partial or none), in the page's window and agency. The people the
   * reader may see only.
   */
  @Roles('admin', 'closer')
  @Get('seller-performance/records')
  sellerPerformanceRecords(
    @CurrentUser() user: RequestUser,
    @Query('employeeId') employeeId?: string,
    @Query('figure') figure?: string,
    @Query('bucket') bucket?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('year') y?: string,
    @Query('month') m?: string,
    @Query('agencyId') agencyId?: string,
  ) {
    return this.service.sellerPerformanceRecords(user, { employeeId, figure, bucket, from, to, year: toInt(y), month: toInt(m), agencyId });
  }

  @Roles('admin', 'closer')
  @Get('daily')
  daily(@Query('date') date: string, @Query('employeeId') employeeId?: string) {
    return this.service.dailySchedules(date, employeeId);
  }

  // สร้าง/รีเฟรชแผนทั้งเดือน (AI auto-scheduler)
  @Roles('admin', 'closer')
  @Post('generate-month')
  generateMonth(@Body() body: { year?: number; month?: number }) {
    return this.service.generateMonth(body?.year, body?.month);
  }

  // วางแผนราย 2 สัปดาห์ (เริ่มจากวันที่ระบุ หรือวันนี้)
  @Roles('admin', 'closer')
  @Post('generate-fortnight')
  generateFortnight(@Body() body: { from?: string }) {
    return this.service.generateFortnight(body?.from);
  }

  // วันหยุดบริษัท (มีผลทุกคน)
  @Roles('admin', 'closer')
  @Get('company-holidays')
  listCompanyHolidays(@Query('year') y?: string, @Query('month') m?: string) {
    return this.service.listCompanyHolidays(toInt(y), toInt(m));
  }

  @Roles('admin', 'closer')
  @Post('company-holidays/toggle')
  toggleCompanyHoliday(@Body() body: { date: string; note?: string }) {
    return this.service.toggleCompanyHoliday(body.date, body.note);
  }

  // Monthly Targets
  @Roles('admin', 'closer')
  @Get('targets')
  getTargets(@Query('year') y?: string, @Query('month') m?: string) {
    return this.service.getTargets(toInt(y), toInt(m));
  }

  @Roles('admin', 'closer')
  @Put('targets')
  upsertTarget(
    @Body() body: { employeeId: string; year: number; month: number; visitTarget: number; newAgencyTarget: number },
  ) {
    return this.service.upsertTarget(body.employeeId, body.year, body.month, body.visitTarget, body.newAgencyTarget);
  }

  // ----- พนักงานดูงานตัวเอง -----
  @Get('my-day')
  myDay(
    @CurrentUser('id') userId: string,
    @CurrentUser('role') role: string,
    @Query('date') date?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('saleId') saleId?: string, // view another person's My Day — see common/work-visibility.ts
    @CurrentUser('activeRole') activeRole?: string,
  ) {
    return this.service.myDay(userId, date, from, to, role, saleId, activeRole);
  }

  // sales ดูปฏิทินตัวเอง + ตั้งวันหยุดตัวเอง
  @Get('my-calendar')
  myCalendar(@CurrentUser('id') userId: string, @Query('year') y?: string, @Query('month') m?: string) {
    return this.service.myCalendar(userId, toInt(y), toInt(m));
  }

  @Post('my-holidays/toggle')
  toggleMyHoliday(@CurrentUser('id') userId: string, @Body() body: { date: string }) {
    return this.service.toggleMyHoliday(userId, body.date);
  }
}
