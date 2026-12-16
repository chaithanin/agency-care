import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { AgencyTransferService } from './agency-transfer.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('agency-transfers')
export class AgencyTransferController {
  constructor(private svc: AgencyTransferService) {}

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('status') status?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.svc.list(user, status, { from, to });
  }

  @Post()
  request(@CurrentUser() user: RequestUser, @Body() body: { agencyId: string; toEmployeeId?: string; reason?: string; kind?: string }) {
    return this.svc.request(user, body);
  }

  @Roles('manager', 'super_admin', 'admin')
  @Patch(':id/approve')
  approve(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { note?: string }) {
    return this.svc.approve(user, id, body?.note);
  }

  @Roles('manager', 'super_admin', 'admin')
  @Patch(':id/reject')
  reject(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { note?: string }) {
    return this.svc.reject(user, id, body?.note);
  }

  @Patch(':id/cancel')
  cancel(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.cancel(user, id);
  }
}
