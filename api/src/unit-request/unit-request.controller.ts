import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { UnitRequestService } from './unit-request.service';

@Controller('unit-requests')
@UseGuards(JwtAuthGuard)
export class UnitRequestController {
  constructor(private service: UnitRequestService) {}

  // สร้างคำขอ (hold/booking/quotation) — ทุก role สร้างได้ (Sales เป็นหลัก)
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: any) {
    return this.service.create(user.id, body);
  }

  @Get()
  list(@CurrentUser() user: RequestUser, @Query('status') status?: string, @Query('scope') scope?: string) {
    return this.service.list(user, { status, scope });
  }

  @Get('stats')
  stats(@CurrentUser() user: RequestUser) {
    return this.service.stats(user);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: any, @CurrentUser() user?: RequestUser) {
    return this.service.update(id, body, user?.id);
  }

  // มอบหมาย Closer — manager/admin/closer
  @Roles('admin', 'super_admin', 'manager', 'closer')
  @Patch(':id/assign')
  assign(@Param('id') id: string, @Body('closerId') closerId: string, @CurrentUser() user?: RequestUser) {
    return this.service.assignCloser(id, closerId, user?.id);
  }
}
