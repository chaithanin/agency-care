import { Controller, Get, Post, Body, Query, Param, UseGuards, Res } from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard, CurrentUser, Roles, ExportOnly } from '../auth/guards';
import { AgencyLocationService } from './agency-location.service';
import type { RequestUser } from '../common/current-user.decorator';

@UseGuards(JwtAuthGuard)
@Controller('agency-locations')
export class AgencyLocationController {
  constructor(private readonly svc: AgencyLocationService) {}

  // ── View (ทุก role ที่ login) ───────────────────────────────────────────────
  // Every view is the caller's sight (owner, 2026-12-10): a manager every agency, anybody else their
  // own agencies' addresses and pins. See AgencyLocationService.scopeFor.
  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('search') search?: string,
    @Query('province') province?: string,
    @Query('zone') zone?: string,
    @Query('status') status?: string,
    @Query('filter') filter?: string,
  ) {
    return this.svc.list({ page, pageSize, search, province, zone, status, filter }, user);
  }

  @Get('duplicates')
  duplicates(@CurrentUser() user: RequestUser) {
    return this.svc.duplicates(user);
  }

  /** agency ที่พิกัดน่าสงสัย เรียงตามงานจริง — ใช้ไล่ verify ให้คุ้มแรง */
  @Get('suspicious')
  suspicious(@CurrentUser() user: RequestUser, @Query('limit') limit?: string) {
    return this.svc.suspicious(limit ? Number(limit) : 100, user);
  }

  @Get('history/:id')
  history(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.history(id, user);
  }

  @Roles('admin', 'super_admin', 'manager')
  @ExportOnly()
  @Get('export')
  async export(
    @Res() res: Response,
    @Query('status') status?: string,
    @Query('province') province?: string,
    @Query('zone') zone?: string,
    @Query('filter') filter?: string,
  ) {
    const csv = await this.svc.exportCsv({ status, province, zone, filter });
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="agency-locations-${stamp}.csv"`);
    res.send(csv);
  }

  // ── Verify / mutate (admin เท่านั้น) ────────────────────────────────────────
  @Roles('admin', 'manager', 'super_admin')
  @Post('verify')
  verify(@Body() body: { id: string }, @CurrentUser('id') userId: string) {
    return this.svc.verify(body.id, userId);
  }

  @Roles('admin', 'manager', 'super_admin')
  @Post('bulk-verify')
  bulkVerify(@Body() body: { ids: string[] }, @CurrentUser('id') userId: string) {
    return this.svc.bulkVerify(body.ids ?? [], userId);
  }

  @Roles('admin', 'manager', 'super_admin')
  @Post('accept')
  accept(
    @Body() body: { id: string; latitude: number; longitude: number; googleMapUrl?: string; formattedAddress?: string },
    @CurrentUser('id') userId: string,
  ) {
    return this.svc.accept(body.id, body, userId);
  }

  @Roles('admin', 'manager', 'super_admin')
  @Post('reject')
  reject(@Body() body: { id: string; remark?: string }, @CurrentUser('id') userId: string) {
    return this.svc.reject(body.id, body, userId);
  }

  @Roles('admin', 'manager', 'super_admin')
  @Post('update')
  update(
    @Body() body: { id: string; latitude: number; longitude: number; remark?: string },
    @CurrentUser('id') userId: string,
  ) {
    return this.svc.updateManual(body.id, body, userId);
  }
}
