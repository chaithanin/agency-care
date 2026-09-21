import { Controller, Get, Query } from '@nestjs/common';
import { Crm360Service } from './crm360.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('crm360')
export class Crm360Controller {
  constructor(private service: Crm360Service) {}

  // GET /crm360 — daily CRM 360° dashboard aggregate (accepts the header filters)
  @Get()
  daily(
    @CurrentUser() user: RequestUser,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('project') project?: string,
    @Query('teamId') teamId?: string,
    @Query('ownerId') ownerId?: string,
    @Query('agencyId') agencyId?: string,
    @Query('source') source?: string,
    @Query('all') all?: string,
    // Gallery Appointments — marina_office | online_meeting | project_visit (blank = all three)
    @Query('mode') mode?: string,
  ) {
    return this.service.daily(user, { dateFrom, dateTo, project, teamId, ownerId, agencyId, source, all, mode });
  }
}
