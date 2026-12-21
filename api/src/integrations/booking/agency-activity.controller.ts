import { BadRequestException, Body, Controller, ForbiddenException, Get, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser, Roles } from '../../auth/guards';
import { AgencyActivityService } from './agency-activity.service';
import { DiscountRequestService } from './discount-request.service';
import { canDecideDiscount, canViewAgencyActivity } from './agency-activity.permissions';

type User = { id: string; name?: string; role?: string; deptCode?: string };

/**
 * หน้าฝั่งทีมเราสำหรับข้อมูลที่ Booking ส่งมา (docs/AGENCY_QUOTATION_DISCOUNT_REQUIREMENTS.md AC-01..07)
 *
 * GET  /api/agency-care/discount-requests?status=&agencyId=&q=&from=&to=&limit=&offset=
 * GET  /api/agency-care/discount-requests/:id
 * POST /api/agency-care/discount-requests/:id/decision   { decision, approvedDiscount?, reason? }   admin / closer
 * POST /api/agency-care/discount-requests/:id/redeliver                                            admin
 * GET  /api/agency-care/activity/summary?from=&to=&agencyId=&q=      (วันที่ไทย YYYY-MM-DD ค่าเริ่มต้น = วันนี้)
 * GET  /api/agency-care/activity/events?from=&to=&agencyId=&q=&type=&limit=
 * GET  /api/agency-care/activity/monthly?month=YYYY-MM&agencyId=&q=&format=csv
 * GET  /api/agency-care/activity/accounts?agencyId=                บัญชี Booking ที่ถูกระงับของเอเจนซี่ (C-08)
 */
@Controller('agency-care')
export class AgencyActivityController {
  constructor(
    private readonly activity: AgencyActivityService,
    private readonly discounts: DiscountRequestService,
  ) {}

  private assertView(user: User) {
    if (!canViewAgencyActivity(user)) throw new ForbiddenException('You do not have access to agency activity');
  }

  @Get('discount-requests')
  list(
    @CurrentUser() user: User,
    @Query('status') status?: string,
    @Query('agencyId') agencyId?: string,
    @Query('q') q?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    this.assertView(user);
    return this.discounts.list({ status, agencyId, q, from, to, limit: Number(limit) || undefined, offset: Number(offset) || undefined })
      .then((r) => ({ ...r, canDecide: canDecideDiscount(user) }));
  }

  @Get('discount-requests/:id')
  get(@CurrentUser() user: User, @Param('id') id: string) {
    this.assertView(user);
    return this.discounts.get(id).then((r) => ({ ...r, canDecide: canDecideDiscount(user) }));
  }

  @Roles('admin', 'closer')
  @Post('discount-requests/:id/decision')
  decide(@CurrentUser() user: User, @Param('id') id: string, @Body() body: { decision?: string; approvedDiscount?: number; reason?: string }) {
    return this.discounts.decide(id, body ?? {}, { id: user.id, name: user.name, role: user.role });
  }

  @Roles('admin')
  @Post('discount-requests/:id/redeliver')
  redeliver(@CurrentUser() user: User, @Param('id') id: string) {
    return this.discounts.redeliver(id, { id: user.id, name: user.name, role: user.role });
  }

  @Get('activity/summary')
  summary(@CurrentUser() user: User, @Query('from') from?: string, @Query('to') to?: string, @Query('agencyId') agencyId?: string, @Query('q') q?: string) {
    this.assertView(user);
    return this.activity.summary({ from, to, agencyId, q });
  }

  @Get('activity/events')
  events(
    @CurrentUser() user: User,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('agencyId') agencyId?: string,
    @Query('q') q?: string,
    @Query('type') type?: string,
    @Query('limit') limit?: string,
  ) {
    this.assertView(user);
    return this.activity.events({ from, to, agencyId, q, type, limit: Number(limit) || undefined });
  }

  @Get('activity/accounts')
  accounts(@CurrentUser() user: User, @Query('agencyId') agencyId?: string) {
    this.assertView(user);
    if (!agencyId) throw new BadRequestException('agencyId is required');
    return this.activity.accountStatus(agencyId);
  }

  @Get('activity/monthly')
  async monthly(
    @CurrentUser() user: User,
    @Res({ passthrough: true }) res: Response,
    @Query('month') month?: string,
    @Query('agencyId') agencyId?: string,
    @Query('q') q?: string,
    @Query('format') format?: string,
  ) {
    this.assertView(user);
    if (format === 'csv') {
      const { filename, body } = await this.activity.monthlyCsv({ month, agencyId, q });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return body;
    }
    return this.activity.monthly({ month, agencyId, q });
  }
}
