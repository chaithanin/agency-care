import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { HelpRequestService, HELP_CATEGORIES, HELP_PRIORITIES, HELP_STATUSES } from './help-request.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('help-requests')
export class HelpRequestController {
  constructor(private svc: HelpRequestService) {}

  /** ตัวเลือกสำหรับฟอร์ม (category / priority / status) */
  @Get('options')
  options() {
    return { categories: HELP_CATEGORIES, priorities: HELP_PRIORITIES, statuses: HELP_STATUSES };
  }

  /** widget: pending / in progress / completed / urgent */
  @Get('dashboard')
  dashboard(@CurrentUser() user: RequestUser) {
    return this.svc.dashboard(user);
  }

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('status') status?: string,
    @Query('mine') mine?: string,
    @Query('agencyId') agencyId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.list(user, { status, mine, agencyId, limit });
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.get(user, id);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: any) {
    return this.svc.create(user, body);
  }

  @Post(':id/accept')
  accept(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.accept(user, id);
  }

  @Post(':id/reject')
  reject(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.svc.reject(user, id, body?.reason);
  }

  @Patch(':id/status')
  status(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { status: string }) {
    return this.svc.updateStatus(user, id, body?.status);
  }

  @Post(':id/comments')
  comment(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { message: string }) {
    return this.svc.comment(user, id, body?.message);
  }
}
