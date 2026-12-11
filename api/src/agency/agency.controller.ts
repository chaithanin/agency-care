import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res, UseInterceptors, UploadedFile, BadRequestException } from '@nestjs/common';
import { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { AgencyService } from './agency.service';
import { AgencyScoreService } from './agency-score.service';
import { CreateAgencyDto, UpdateAgencyDto } from './dto/agency.dto';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { StorageService } from '../storage/storage.service';
import { AGENCY_APPROVER_ROLES, AGENCY_AWAITING_APPROVAL } from './agency-approval.rules';
import { readMasterPeriod } from './master-period.rules';

@Controller('agencies')
export class AgencyController {
  constructor(
    private service: AgencyService,
    private agencyScoreService: AgencyScoreService,
    private storage: StorageService,
  ) {}

  // อัพโหลดเอกสารสัญญาของ agency → เก็บใน private bucket (คืน object path ไม่ใช่ public URL)
  @Post(':id/agreement-file')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  async uploadAgreementFile(@CurrentUser() user: RequestUser, @Param('id') id: string, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Please attach a file');
    const { path } = await this.storage.savePrivate(file, 'agreements');
    return this.service.addAgreementFile(id, { name: file.originalname, path, type: file.mimetype, size: file.size }, user?.id);
  }

  // ดาวน์โหลดเอกสารสัญญา — proxy ผ่าน backend (auth-gated, ไม่เปิด public)
  @Get(':id/agreement-file/download')
  async downloadAgreementFile(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query('path') path: string, @Res() res: Response) {
    if (!path) throw new BadRequestException('missing path');
    // ยืนยันว่า path เป็นของ agency นี้จริง (กันเดา path) + สิทธิ์เข้าถึง agency
    const ok = await this.service.agencyHasFile(id, path, user);
    if (!ok) throw new BadRequestException('File not found');
    const { buffer, contentType } = await this.storage.getPrivate(path);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', 'inline');
    res.send(buffer);
  }

  @Delete(':id/agreement-file')
  removeAgreementFile(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { path: string }) {
    return this.service.removeAgreementFile(id, body.path, user?.id);
  }

  /**
   * รูป agency — อัปโหลดได้หลายรูป (JPG/JPEG/PNG/WEBP)
   * คืน { url, name } ให้ฟอร์มถือไว้ แล้วบันทึกพร้อมตัว agency
   */
  @Post('photos/upload')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, file, cb) =>
        cb(null, /^image\/(jpe?g|png|webp)$/i.test(file.mimetype)),
    }),
  )
  async uploadAgencyPhoto(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Please attach a JPG, JPEG, PNG or WEBP image');
    const url = await this.storage.save(file, 'agency-photos');
    return { url, name: file.originalname };
  }

  /** หัวข้อ 3-6 ครบหรือยัง — Matrix ใช้ตรวจก่อนให้วางแผน */
  @Get(':id/profile-status')
  profileStatus(@Param('id') id: string) {
    return this.service.profileStatus(id);
  }

  // Original message attachment (register contact) — 1 ไฟล์/agency
  @Post(':id/original-message-file')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  async uploadOriginalMessageFile(@CurrentUser() user: RequestUser, @Param('id') id: string, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Please attach a file');
    const { path } = await this.storage.savePrivate(file, 'original-messages');
    return this.service.setOriginalMessageFile(id, { path, name: file.originalname }, user?.id);
  }

  @Get(':id/original-message-file/download')
  async downloadOriginalMessageFile(@CurrentUser() user: RequestUser, @Param('id') id: string, @Res() res: Response) {
    const path = await this.service.getOriginalMessageFilePath(id, user);
    if (!path) throw new BadRequestException('File not found');
    const { buffer, contentType } = await this.storage.getPrivate(path);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', 'inline');
    res.send(buffer);
  }

  // อ่านได้ทุก role — sales เห็นเฉพาะ agency ที่ตัวเองดูแล, closer เห็นของทีม, manager เห็นทั้งหมด
  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('zone') zone?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
  ) {
    // รองรับทั้ง q และ search (alias) — บางหน้าเรียกด้วย search
    return this.service.list(user, { zone, status, q: q ?? search, limit: limit ? Number(limit) : undefined });
  }

  // Focus list — agency เป้าหมาย (ต้องอยู่ก่อน :id)
  @Get('focus-list')
  focusList() {
    return this.service.focusList();
  }

  @Roles('admin', 'closer')
  @Patch(':id/focus')
  toggleFocus(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body('isFocus') isFocus: boolean) {
    return this.service.setFocus(id, isFocus, user?.id);
  }

  // Phase 7: สรุป pipeline (ต้องอยู่ก่อน :id)
  @Roles('admin', 'closer')
  @Get('pipeline')
  pipeline() {
    return this.service.pipelineStats();
  }

  // ตรวจ duplicate ก่อนสร้าง (ต้องอยู่ก่อน :id)
  @Roles('admin', 'closer')
  @Get('check-duplicate')
  checkDuplicate(
    @Query('name') name: string,
    @Query('phone') phone?: string,
    @Query('email') email?: string,
    @Query('taxId') taxId?: string,
    @Query('excludeId') excludeId?: string,
  ) {
    return this.service.checkDuplicate(name, phone, email, taxId, excludeId);
  }

  @Roles('admin', 'closer')
  @Get('contract-expiry-alerts')
  getContractExpiryAlerts() {
    return this.service.getContractExpiryAlerts();
  }

  /**
   * Agencies for a picker, searchable, NOT scoped to the caller's own book (FR04, 2026-10-12).
   *
   * `GET /agencies` deliberately shows a salesperson only the agencies assigned to them. That is
   * right for every other screen and wrong for exactly one: asking for an agency you do not have.
   * A transfer request could therefore never be raised for somebody else's agency, because the
   * requester could not find it. This endpoint exists so that one flow can work.
   *
   * It is the narrowest thing that answers "which agency do you mean": id, code, name, and who
   * holds it now - no phone, no address, no financial field, no score. The owner's name is
   * included because the requester is asking to take it from that person and should see who that
   * is before sending; the transfer list already shows the same name.
   *
   * MUST stay above `@Get(':id')`, or Nest matches 'options' as an agency id.
   */
  @Get('options')
  @Roles()
  options(@Query('q') q?: string) {
    return this.service.options(q);
  }

  /**
   * The agencies this viewer may pick from — id, code, name.
   *
   * For a dropdown. `GET /agencies` was being used for this and is the slowest endpoint anyone
   * waits on (1.04s at p95, against 0.07s for everything else) because it reads a 121-column row
   * and an assignments join per agency. `GET /agencies/options` above is NOT the alternative: it
   * caps at 30 rows and applies no visibility rule, either of which would have lost rows silently.
   *
   * Returns `{ items, total, truncated }` rather than a bare array, so a caller can tell the
   * difference between "that is all of them" and "that is as many as you were given".
   *
   * MUST stay above `@Get(':id')`, or Nest matches 'picker' as an agency id — the same trap the
   * comment on `options` records.
   */
  @Get('picker')
  picker(@CurrentUser() user: RequestUser, @Query('q') q?: string) {
    return this.service.picker(user, q);
  }

  /**
   * Agency Performance — deals introduced per agency, per year.
   *
   * MUST stay above `@Get(':id')`, like `options` and `picker` above it, or Nest matches
   * 'performance' as an agency id and the report answers 404 for a name that plainly exists.
   *
   * Management-only, and narrow on purpose: this is every agency's figures side by side, which is
   * a different thing from the scoped agency list a seller reads. Widening it is an owner
   * decision, not a default.
   */
  @Roles('manager', 'super_admin', 'admin')
  @Get('performance')
  performance(
    @Query('years') years?: string,
    @Query('project') project?: string,
    @Query('q') q?: string,
    @Query('sold') sold?: string,
    @Query('sellerId') sellerId?: string,
  ) {
    // `?years=2024,2025` picks the columns. Absent or empty means every year in the data.
    // `?q=` searches agency, seller, customer, unit and booking number (owner, 2026-11-30).
    // `?sold=none` lists only agencies that introduced deals and won none of them (2026-12-03).
    // `?sellerId=` (or a search that is one salesperson's name) counts only the deals they sold.
    return this.service.performance(years, project, q, sold, sellerId);
  }

  /** The deals behind one row of the performance report. Declared above `:id` for the same reason. */
  @Roles('manager', 'super_admin', 'admin')
  @Get('performance/deals')
  performanceDeals(
    @Query('agencyId') agencyId?: string,
    @Query('years') years?: string,
    @Query('project') project?: string,
    @Query('q') q?: string,
    @Query('sellerId') sellerId?: string,
  ) {
    // `agencyId` empty = the "no agency" row of the report.
    return this.service.performanceDeals(agencyId || null, years, project, q, sellerId);
  }

  /**
   * The Master Agency list's figures per agency - units sold, last sale, projects, visits, calls,
   * customers brought (owner, 2026-12-10). One answer for every agency, counted in grouped queries.
   *
   * Management only, like `performance`: it is every agency's figures side by side, and the owner
   * called the Master Agency list confidential ("this data base is only for admin user"). A seller
   * still reads the same figures for each agency they look after, on its own page
   * (`:id/relationship`). Declared above `:id` for the same reason as everything here.
   */
  @Roles('manager', 'super_admin', 'admin')
  @Get('master-stats')
  masterStats(@Query('from') from?: string, @Query('to') to?: string, @Query('years') years?: string) {
    // `?years=2024,2026` or `?from=&to=` counts the same figures over that period (2026-12-10,
    // Agencies → Scores); neither is all time, as the list has always asked for.
    return this.service.masterStats(readMasterPeriod({ from, to, years }));
  }

  /**
   * The agency approval queue - the /agency-approvals page.
   *
   * MUST stay above `@Get(':id')`, like `options`, `picker` and `performance`. It was declared
   * down with the other approval routes (2026-06-24 to 2026-11-20), so Nest matched
   * 'approval-queue' as an agency id: the page that calls it, added 2026-10-26, said
   * "Agency not found" from its first day.
   *
   * `manager` is listed because it has to be: since 2026-11-30 RolesGuard lets only super_admin
   * through every @Roles, so a manager reads this queue by being named here. (This note used to
   * say the opposite; it predated that change.)
   */
  @Get('approval-queue')
  @Roles('admin', 'super_admin', 'manager', 'closer')
  approvalQueue(@Query('status') status?: string) {
    return this.service.listByApprovalStatus(status ?? AGENCY_AWAITING_APPROVAL);
  }

  @Roles('admin', 'closer')
  @Get('score/:id')
  calcScore(@Param('id') id: string) {
    return this.agencyScoreService.calcScore(id).then((score) => ({ score }));
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.get(id, user);
  }

  /** Totals for the agency's own page: units sold, customers brought, visits, calls. */
  /** FR16 - one call, one agency id: identity, location, sellers, sold units and recent history. */
  @Get(':id/ad-context')
  adContext(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query('limit') limit?: string) {
    const n = Number(limit);
    return this.service.adContext(user, id, Number.isFinite(n) && n > 0 ? Math.min(30, Math.trunc(n)) : 8);
  }

  @Get(':id/relationship')
  relationship(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.relationship(user, id);
  }

  @Get(':id/timeline')
  getTimeline(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('type') type?: string,
    @Query('employeeId') employeeId?: string,
    @Query('project') project?: string,
  ) {
    return this.service.getTimeline(id, { from, to, type, employeeId, project }, user);
  }

  // HR-00046 — log WhatsApp / LINE chat opened
  @Post(':id/log-communication')
  logComm(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { channel: string }) {
    return this.service.logCommunication(user, id, body?.channel ?? 'other');
  }

  // ── พนักงานในออฟฟิศของ agency ────────────────────────────────────────────
  @Get(':id/staff')
  listStaff(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.listStaff(id, user);
  }

  /**
   * Which units each of the agency's people sold with us, by the deals that name them (2026-12-10).
   * Same access as the people list beside it: whoever may open the agency.
   */
  @Get(':id/staff-sales')
  staffSales(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.staffSales(user, id);
  }

  @Roles('admin', 'closer')
  @Post(':id/staff')
  addStaff(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: any) {
    return this.service.addStaff(id, body, user?.id);
  }

  @Roles('admin', 'closer')
  @Patch('staff/:staffId')
  updateStaff(@CurrentUser() user: RequestUser, @Param('staffId') staffId: string, @Body() body: any) {
    return this.service.updateStaff(staffId, body, user?.id);
  }

  @Roles('admin', 'closer')
  @Delete('staff/:staffId')
  removeStaff(@CurrentUser() user: RequestUser, @Param('staffId') staffId: string) {
    return this.service.removeStaff(staffId, user?.id);
  }

  // เติมพิกัดอัตโนมัติเป็นชุด (ทีละ limit ร้าน)
  @Roles('admin', 'closer')
  @Post('geocode')
  geocode(@CurrentUser() user: RequestUser, @Query('limit') limit?: string) {
    return this.service.geocodeMissing(limit ? Number(limit) : 50, user?.id);
  }

  // ดึงพิกัดจากลิงก์ Google Maps (รองรับลิงก์ย่อ maps.app.goo.gl ที่ต้อง follow redirect)
  @Post('resolve-link')
  resolveLink(@Body() body: { url?: string }) {
    return this.service.resolveMapLink(body?.url ?? '');
  }

  /**
   * The Master Agency list's CSV import. Management only since 2026-12-10, with the list itself: the
   * owner closed the Master Agency list, its export and its import to everyone below management.
   */
  @Roles('manager', 'super_admin', 'admin')
  @Post('bulk-import')
  bulkImport(@CurrentUser() user: RequestUser, @Body() body: { rows: any[] }) {
    return this.service.bulkImport(body.rows ?? [], user?.id);
  }

  // Venio master import — name-based (safe: fill empty only + create new)
  @Post('import-master')
  @Roles('admin', 'manager', 'super_admin')
  importMaster(@CurrentUser() user: RequestUser, @Body() body: { rows: any[] }) {
    return this.service.importMaster(body.rows ?? [], user?.id);
  }

  @Roles('admin', 'closer')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateAgencyDto) {
    return this.service.create(dto, user.id, user);
  }

  @Roles('manager', 'super_admin', 'admin')
  @Delete(':id')
  removeAgency(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.remove(id, user?.id);
  }

  // Sales แก้ได้เฉพาะ agency ที่ตัวเองดูแล — ตรวจระดับ record ใน service
  @Roles('admin', 'super_admin', 'manager', 'closer', 'sales', 'staff')
  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: UpdateAgencyDto) {
    return this.service.update(id, dto, user.id, user);
  }

  // ─── Commission / Bonus ────────────────────────────────────────────────────

  @Get(':id/commissions')
  listCommissions(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.listCommissions(id, user);
  }

  @Roles('admin', 'closer', 'super_admin')
  @Post(':id/commissions')
  addCommission(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @Body() body: { type: string; amount: number; periodDate: string; description?: string },
  ) {
    return this.service.addCommission(id, body, user.id);
  }

  @Roles('admin', 'closer', 'super_admin')
  @Delete(':id/commissions/:cid')
  deleteCommission(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('cid') cid: string) {
    return this.service.deleteCommission(id, cid, user?.id);
  }

  // ─── Approval Workflow ─────────────────────────────────────────────────────
  // `GET approval-queue` is declared above `@Get(':id')`, not here - see the note on it there.

  @Patch(':id/submit-approval')
  @Roles('admin', 'closer', 'sales')
  submitApproval(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.service.submitForApproval(id, user.id);
  }

  @Patch(':id/approve')
  @Roles(...AGENCY_APPROVER_ROLES)
  approveAgency(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.service.approveAgency(id, user.id);
  }

  @Patch(':id/reject-approval')
  @Roles(...AGENCY_APPROVER_ROLES)
  rejectAgency(@Param('id') id: string, @CurrentUser() user: RequestUser, @Body() body: { reason?: string }) {
    return this.service.rejectAgency(id, user.id, body.reason);
  }

  @Patch(':id/toggle-automation')
  @Roles('admin', 'closer')
  toggleAutomation(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.toggleAutomation(id, user?.id);
  }

  // สร้างโค้ดผูก LINE ให้ agency (agency ส่งโค้ดนี้ให้ bot เพื่อรับ price list/promo)
  @Post(':id/line-bind-code')
  @Roles('admin', 'closer', 'super_admin', 'manager', 'sales')
  lineBindCode(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.generateLineBindCode(id, user?.id);
  }

  // ยกเลิกการผูก LINE ของ agency
  @Delete(':id/line')
  @Roles('admin', 'closer', 'super_admin', 'manager')
  unlinkLine(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.unlinkLine(id, user?.id);
  }
}
