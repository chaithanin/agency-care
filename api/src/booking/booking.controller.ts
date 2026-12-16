import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { BookingService } from './booking.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { BOOKING_READ_ROLES, BOOKING_REGISTER_ROLES } from './booking-list.rules';

// HR-00047 manage roles: Admin / Marketing (+ manager/super_admin). Agency Support Manager (a position)
// gets access via their manager/admin role; the RolesGuard keys off UserRole, not job position.
const PRICE_LIST_ROLES = ['admin', 'super_admin', 'manager', 'marketing'] as const;

@Controller('bookings')
export class BookingController {
  constructor(private service: BookingService) {}

  // ── HR-00047: Price List PDF files ──
  @Get('price-list-files')
  priceListFiles(@Query('project') project?: string) { return this.service.listPriceListFiles(project); }

  @Post('price-list-files')
  @Roles(...PRICE_LIST_ROLES)
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 30 * 1024 * 1024 } }))
  uploadPriceListFile(@UploadedFile() file: Express.Multer.File, @Body() body: Record<string, unknown>, @CurrentUser('id') userId?: string) {
    if (!file) throw new BadRequestException('A PDF file is required');
    return this.service.addPriceListFile({ buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype }, body ?? {}, userId);
  }

  @Patch('price-list-files/:id/active')
  @Roles(...PRICE_LIST_ROLES)
  setPriceListFileActive(@Param('id') id: string, @Body() body: { isActive: boolean }, @CurrentUser('id') userId?: string) {
    return this.service.setPriceListFileActive(id, !!body.isActive, userId);
  }

  @Delete('price-list-files/:id')
  @Roles(...PRICE_LIST_ROLES)
  deletePriceListFile(@Param('id') id: string, @CurrentUser('id') userId?: string) {
    return this.service.deletePriceListFile(id, userId);
  }

  // Every write on the Booking page is management's (2026-12-09; see BOOKING_REGISTER_ROLES). Its
  // list and its counts are open to the sales team too since 2026-12-15 (#15), each to the deals
  // they are on: the service narrows them (bookingPageSightWhere), so the route is never the only
  // check. Units, the price list and the quota report below stay open: the Price List and the deal
  // window read them.
  @Get()
  @Roles(...BOOKING_READ_ROLES)
  list(
    @CurrentUser() user: RequestUser,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('viewedFrom') viewedFrom?: string,
    @Query('viewedTo') viewedTo?: string,
    @Query('project') project?: string,
    @Query('sellers') sellers?: string,
  ) {
    return this.service.list(user, { status, from, to, viewedFrom, viewedTo, project, sellers });
  }

  @Get('summary')
  @Roles(...BOOKING_READ_ROLES)
  summary(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('viewedFrom') viewedFrom?: string,
    @Query('viewedTo') viewedTo?: string,
    @Query('project') project?: string,
    @Query('sellers') sellers?: string,
  ) {
    return this.service.summary(user, { from, to, viewedFrom, viewedTo, project, sellers });
  }

  // ── Units (ห้อง) ──
  @Get('unit-projects')
  unitProjects() {
    return this.service.unitProjects();
  }

  @Get('units')
  units(
    @Query('project') project?: string, @Query('status') status?: string, @Query('q') q?: string,
    @Query('type') type?: string, @Query('promo') promo?: string,
    @Query('minPrice') minPrice?: string, @Query('maxPrice') maxPrice?: string,
  ) {
    return this.service.listUnits({ project, status, q, type, promo, minPrice, maxPrice });
  }

  // สรุป price list ต่อโครงการ (จำนวน/ว่าง/จอง/promo/ช่วงราคา)
  @Get('price-list-stats')
  priceListStats() {
    return this.service.priceListStats();
  }

  /** AC-04 - units by project and building, split by ownership quota. */
  @Get('quota-report')
  quotaReport(
    @Query('project') project?: string,
    @Query('building') building?: string,
    @Query('floor') floor?: string,
    @Query('size') size?: string,
    @Query('status') status?: string,
    @Query('room') room?: string,
  ) {
    return this.service.quotaReport({ project, building, floor, size, status, room });
  }

  @Get('units/:id/price-history')
  unitPriceHistory(@Param('id') id: string) {
    return this.service.unitPriceHistory(id);
  }

  // The hot-deal star. The page shows it to these roles only and the server did not ask - the
  // same gap the unit import had (#351). A promo flag changes what every salesperson is shown
  // first, so it is not anybody's to set.
  @Patch('units/:id/promo')
  @Roles(...PRICE_LIST_ROLES)
  setUnitPromo(@Param('id') id: string, @Body() body: { isPromo: boolean; promoNote?: string }, @CurrentUser('id') userId?: string) {
    return this.service.setUnitPromo(id, !!body.isPromo, body.promoNote, userId);
  }

  // #3 — edit / delete unit (Price List management). Manage = admin / super_admin / manager / marketing
  @Patch('units/:id')
  @Roles('admin', 'super_admin', 'manager', 'marketing')
  updateUnit(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser('id') userId?: string) {
    return this.service.updateUnit(id, body ?? {}, userId);
  }

  @Delete('units/:id')
  @Roles('admin', 'super_admin', 'manager', 'marketing')
  deleteUnit(@Param('id') id: string, @CurrentUser('id') userId?: string) {
    return this.service.deleteUnit(id, userId);
  }

  // The page shows Import to these roles only, and the server did not ask: any signed-in account
  // - an agency-side one included - could rewrite the price and status of every unit.
  @Post('units/import')
  @Roles(...PRICE_LIST_ROLES)
  importUnits(@Body() body: { rows: Record<string, unknown>[] }, @CurrentUser('id') userId?: string) {
    return this.service.bulkImportUnits(body.rows ?? [], userId);
  }

  @Post()
  @Roles(...BOOKING_REGISTER_ROLES)
  create(@CurrentUser() user: RequestUser, @Body() body: Record<string, unknown>) {
    return this.service.create(user, body);
  }

  // The four writes below take the deal's own rule (deals/deal-sight.ts): a manager, or a booking in
  // the caller's sight. They took no user before, so anyone could change any booking.
  @Patch(':id')
  @Roles(...BOOKING_REGISTER_ROLES)
  update(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser() user: RequestUser) {
    return this.service.update(id, body, user?.id, user);
  }

  @Post(':id/advance')
  @Roles(...BOOKING_REGISTER_ROLES)
  advance(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.service.advance(id, user?.id, user);
  }

  @Post(':id/revert')
  @Roles(...BOOKING_REGISTER_ROLES)
  revert(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.service.revert(id, user?.id, user);
  }

  @Post(':id/cancel')
  @Roles(...BOOKING_REGISTER_ROLES)
  cancel(@Param('id') id: string, @Body() body: { lostReason?: string }, @CurrentUser() user: RequestUser) {
    return this.service.cancel(id, body?.lostReason, user?.id, user);
  }
}
