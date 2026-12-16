import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { DealsService } from './deals.service';
import { SellerLinkService } from './seller-link.service';
import { DepartedDealsService } from './departed-deals.service';
import { DealCalendarService } from './deal-calendar.service';
import { SoldReportService } from './sold-report.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { Roles } from '../auth/guards';
import { CreateTaskDto } from '../task/dto/task.dto';
import { BOOKING_READ_ROLES, BOOKING_REGISTER_ROLES } from '../booking/booking-list.rules';

@Controller('deals')
export class DealsController {
  constructor(
    private service: DealsService,
    private sellerLinks: SellerLinkService,
    private departed: DepartedDealsService,
    private calendarSvc: DealCalendarService,
    private soldReport: SoldReportService,
  ) {}

  /**
   * Imported seller names waiting to be mapped, and the mappings already made (owner, 2026-10-16).
   *
   * `@Roles` is not enough on its own — RolesGuard lets a manager and a super admin through every
   * list — so the service checks the PERMANENT role as well (`SELLER_LINK_ROLES`). Attribution
   * decides whose sales figure a deal lands in, which is the number people are paid on.
   */
  @Roles('admin', 'super_admin', 'manager')
  @Get('seller-links')
  sellerLinks_board(@CurrentUser() user: RequestUser) {
    return this.sellerLinks.board(user);
  }

  @Roles('admin', 'super_admin', 'manager')
  @Post('seller-links')
  linkSeller(
    @CurrentUser() user: RequestUser,
    @Body() body: { name: string; userId?: string | null; ignored?: boolean; note?: string },
  ) {
    return this.sellerLinks.link(user, body);
  }

  @Roles('admin', 'super_admin', 'manager')
  @Delete('seller-links/:id')
  unlinkSeller(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.sellerLinks.unlink(user, id);
  }

  /**
   * Open deals still sitting with a seller who has left (owner, 2026-10-20).
   *
   * The Team page lists people who are still here, so these deals appear in nobody's figures and in
   * no overdue count however late they get. Like the seller mappings above, `@Roles` is not enough
   * on its own — the service checks the permanent role as well.
   */
  @Roles('admin', 'super_admin', 'manager')
  @Get('departed-sellers')
  departedSellers(@CurrentUser() user: RequestUser) {
    return this.departed.board(user);
  }

  /**
   * Open deals the Kanban board does not draw as a card, whoever holds them, and the action that
   * brings an imported one back into operation. See the service for what that flag really governs.
   */
  @Roles('admin', 'super_admin', 'manager')
  @Get('hidden-from-board')
  hiddenFromBoard(@CurrentUser() user: RequestUser) {
    return this.departed.hiddenFromBoard(user);
  }

  @Roles('admin', 'super_admin', 'manager')
  @Post('hidden-from-board/show')
  showOnBoard(@CurrentUser() user: RequestUser, @Body() body: { dealIds?: string[] }) {
    return this.departed.showOnBoard(user, body);
  }

  @Roles('admin', 'super_admin', 'manager')
  @Post('departed-sellers/reassign')
  reassignDeparted(
    @CurrentUser() user: RequestUser,
    @Body() body: { dealIds?: string[]; toUserId?: string },
  ) {
    return this.departed.reassign(user, body);
  }

  @Get('board')
  board(
    @CurrentUser() user: RequestUser,
    @Query('owner') owner?: string,
    @Query('saleId') saleId?: string,
    @Query('closerId') closerId?: string,
    @Query('agencyId') agencyId?: string,
    @Query('project') project?: string,
    @Query('label') label?: string,
    @Query('labels') labels?: string,
    @Query('nextAction') nextAction?: string,
    @Query('q') q?: string,
    @Query('probability') probability?: string,
    @Query('stages') stages?: string,
    @Query('dateField') dateField?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('missing') missing?: string,
    @Query('pipeline') pipeline?: string,
  ) {
    return this.service.board(user, { owner, saleId, closerId, agencyId, project, label, labels, nextAction, q, probability, stages, dateField, dateFrom, dateTo, missing, pipeline });
  }

  /**
   * The board as a month (owner, 2026-12-09, 57.jpg: "Calendar view in the Online Pipeline: customer
   * plans, follow-ups and activities"). The board's own filters, and the board's own deals: they are
   * read through the board's query, sight rule included (deal-calendar.service.ts). Every internal
   * role that opens the board; an outside agency account does not.
   */
  @Roles('admin', 'manager', 'super_admin', 'closer', 'sales', 'staff', 'read_only')
  @Get('calendar')
  calendar(
    @CurrentUser() user: RequestUser,
    @Query('month') month?: string,
    @Query('owner') owner?: string,
    @Query('saleId') saleId?: string,
    @Query('closerId') closerId?: string,
    @Query('agencyId') agencyId?: string,
    @Query('project') project?: string,
    @Query('label') label?: string,
    @Query('labels') labels?: string,
    @Query('nextAction') nextAction?: string,
    @Query('q') q?: string,
    @Query('probability') probability?: string,
    @Query('stages') stages?: string,
    @Query('dateField') dateField?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('missing') missing?: string,
    @Query('pipeline') pipeline?: string,
  ) {
    return this.calendarSvc.month(user, { month, owner, saleId, closerId, agencyId, project, label, labels, nextAction, q, probability, stages, dateField, dateFrom, dateTo, missing, pipeline });
  }

  /**
   * Who has to fix what before the grace period runs out (owner, 2026-10-29).
   *
   * Read-only and no filters: the whole point is one number everybody argues from, and a summary
   * that can be filtered is a summary two people quote differently.
   */
  @Get('incomplete-summary')
  incompleteSummary(@CurrentUser() user: RequestUser) {
    return this.service.incompleteSummary(user);
  }

  // #10 — Closed Deals module. It is the Sold tab of Booking: open to the sales team since
  // 2026-12-15 (#15), each to the deals they are on (the service narrows it); Restore below and the
  // sales report stay management's.
  @Get('closed')
  @Roles(...BOOKING_READ_ROLES)
  closed(
    @CurrentUser() user: RequestUser,
    @Query('q') q?: string,
    @Query('owner') owner?: string,
    @Query('agencyId') agencyId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('status') status?: string,
    @Query('project') project?: string,
    @Query('nationality') nationality?: string,
  ) {
    return this.service.closedDeals(user, { q, owner, agencyId, from, to, status, project, nationality });
  }

  /**
   * #37 - the Sold tab's sales report: units and value by month, project, seller, agency, buyer
   * nationality and payment, each figure with the rooms it counts. Mango by book date, the Manager
   * Report's figure (deals/sold-report.rules.ts). Management only, though the tab itself is open to
   * the sales team: it is every seller's sales, not the reader's own.
   */
  @Get('sold-report')
  @Roles(...BOOKING_REGISTER_ROLES)
  soldReportOf(@Query('from') from?: string, @Query('to') to?: string) {
    return this.soldReport.report({ from, to });
  }

  /**
   * The nationalities actually recorded, for the filter dropdowns (owner, 2026-10-02).
   *
   * The field has been stored since September and could never be searched on. The full ISO country
   * list is already in the web app, but offering two hundred countries when eleven are in use makes
   * the filter worse, so this returns only what is really there.
   */
  @Get('nationalities')
  nationalities() {
    return this.service.nationalitiesInUse();
  }

  @Post('closed/:id/restore')
  @Roles(...BOOKING_REGISTER_ROLES)
  restore(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.restoreDeal(user, id);
  }

  // แปลง Lead → Deal (กฎข้อ 1)
  @Post('from-lead/:leadId')
  fromLead(@CurrentUser() user: RequestUser, @Param('leadId') leadId: string, @Body() body: Record<string, unknown>) {
    return this.service.convertLeadToDeal(user, leadId, body ?? {});
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: Record<string, unknown>) {
    // `_system` is the server's own flag (Lead Registration creating a deal): it skips the agency
    // gate and the customer check, so a request may not claim it.
    const { _system: _ignored, ...dto } = body ?? {};
    return this.service.create(user, dto);
  }

  /** Customers to link to a deal: only those in the caller's sight (common/customer-sight.ts). */
  @Get('lead-search')
  leadSearch(@CurrentUser() user: RequestUser, @Query('q') q?: string) {
    return this.service.leadSearch(user, q ?? '');
  }

  @Post('import-venio')
  @Roles('manager', 'super_admin', 'admin')
  importVenio(@CurrentUser() user: RequestUser, @Body() body?: { scope?: string }) {
    return this.service.importFromVenio(user, { scope: body?.scope });
  }

  @Post('import-rows')
  @Roles('manager', 'super_admin', 'admin')
  importRows(@CurrentUser() user: RequestUser, @Body() body: { rows: any[] }) {
    return this.service.importRows(user, body?.rows ?? []);
  }

  @Get('stages')
  stages() {
    return this.service.listStages();
  }

  @Get('meta')
  meta(@CurrentUser() user: RequestUser) {
    return this.service.meta(user);
  }

  // วันเริ่มต้นของข้อมูลที่แสดงบนบอร์ด — อ่านได้ทุกคน แก้ได้เฉพาะ manager ขึ้นไป
  @Get('settings')
  getSettings() {
    return this.service.getSettings();
  }

  @Roles('manager', 'super_admin', 'admin')
  @Patch('settings')
  updateSettings(@CurrentUser() user: RequestUser, @Body() body: { startDate?: string | null }) {
    return this.service.updateSettings(user, body);
  }

  @Get('report')
  report(
    @CurrentUser() user: RequestUser,
    @Query('period') period?: string,
    @Query('owner') owner?: string,
    @Query('closer') closer?: string,
    @Query('dateField') dateField?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    /** sales | online | all (default): the board the report is opened from - pipeline.rules.ts */
    @Query('pipeline') pipeline?: string,
    /** The board's search words (deal-search.rules.ts). */
    @Query('q') q?: string,
    /** The deals behind one number: a row's `key` ('' = the Total line) and a column key or `customers`. */
    @Query('row') row?: string,
    @Query('col') col?: string,
  ) {
    return this.service.report(user, { period, owner, closer, dateField, dateFrom, dateTo, pipeline, q, row, col });
  }

  // ส่ง deal เข้า CTN Booking system (Google Sheet) — Manager/Admin only (ไม่รวม closer/sales)
  @Post(':id/send-to-booking')
  @Roles('manager', 'super_admin', 'admin')
  sendToBooking(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.sendToBookingSystem(user, id);
  }

  @Post('stages')
  @Roles('manager', 'super_admin', 'admin')
  createStage(@CurrentUser() user: RequestUser, @Body() body: any) {
    return this.service.createStage(user.id, body);
  }

  @Patch('stages/:id')
  @Roles('manager', 'super_admin', 'admin')
  updateStage(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: any) {
    return this.service.updateStage(user.id, id, body);
  }

  @Delete('stages/:id')
  @Roles('manager', 'super_admin', 'admin')
  removeStage(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.removeStage(user.id, id);
  }

  // เฟส 2 — เสนอ Lead ที่น่าจะเป็นลูกค้าของดีลนี้ (จับจากชื่อ/เบอร์)
  @Get(':id/lead-suggestions')
  leadSuggestions(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.leadSuggestions(user, id);
  }

  @Get(':id')
  detail(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.detail(user, id);
  }

  /**
   * Raise a task from the deal dialog. It lands under "Related tasks" on this deal, on the
   * assignee's calendar and My Day, and on the Activity Plan — all by the same `dueDate`, which is
   * why the dialog insists on one.
   *
   * No `@Roles`: the deal's own read rule decides, in `createTask`. A role list here would be a
   * SECOND rule about who may touch a deal, and this repository has been bitten by two rules
   * deciding one thing before.
   */
  /** The units this deal may pick from. Scoped by the deal's own read rule, inside the service. */
  @Get(':id/units')
  unitOptions(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query('project') project?: string) {
    return this.service.unitOptions(user, id, project);
  }

  @Post(':id/tasks')
  createTask(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: CreateTaskDto) {
    return this.service.createTask(user, id, dto);
  }

  @Patch(':id/stage')
  moveStage(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { stage: string; reason?: string; subStatus?: string }) {
    return this.service.moveStage(user, id, body.stage, body.reason, body.subStatus);
  }

  /** Phase 1 — what the Convert to Sold Deal wizard needs, incl. agents filtered by agency. */
  @Get(':id/sold-deal-context')
  soldDealContext(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query('agencyId') agencyId?: string) {
    return this.service.soldDealContext(user, id, agencyId);
  }

  /** Phase 1 — create the Sold Deal in one transaction (the only way a sale is created). */
  @Post(':id/convert-to-sold')
  convertToSold(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.service.convertToSoldDeal(user, id, body as never);
  }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.service.update(user, id, body);
  }

  @Delete(':id')
  // Permission is enforced in the service: manager/admin OR the deal's creator (D5).
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body?: { reason?: string }) {
    return this.service.remove(user, id, body?.reason);
  }
}
