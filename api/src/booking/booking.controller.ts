import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { BookingService } from './booking.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('bookings')
export class BookingController {
  constructor(private service: BookingService) {}

  @Get()
  list(@CurrentUser() user: RequestUser, @Query('status') status?: string) {
    return this.service.list(user, { status });
  }

  @Get('summary')
  summary(@CurrentUser() user: RequestUser) {
    return this.service.summary(user);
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

  @Get('units/:id/price-history')
  unitPriceHistory(@Param('id') id: string) {
    return this.service.unitPriceHistory(id);
  }

  @Patch('units/:id/promo')
  setUnitPromo(@Param('id') id: string, @Body() body: { isPromo: boolean; promoNote?: string }) {
    return this.service.setUnitPromo(id, !!body.isPromo, body.promoNote);
  }

  @Post('units/import')
  importUnits(@Body() body: { rows: Record<string, unknown>[] }, @CurrentUser('id') userId?: string) {
    return this.service.bulkImportUnits(body.rows ?? [], userId);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: Record<string, unknown>) {
    return this.service.create(user, body);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser('id') userId?: string) {
    return this.service.update(id, body, userId);
  }

  @Post(':id/advance')
  advance(@Param('id') id: string, @CurrentUser('id') userId?: string) {
    return this.service.advance(id, userId);
  }

  @Post(':id/revert')
  revert(@Param('id') id: string, @CurrentUser('id') userId?: string) {
    return this.service.revert(id, userId);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string, @Body() body: { lostReason?: string }, @CurrentUser('id') userId?: string) {
    return this.service.cancel(id, body?.lostReason, userId);
  }
}
