import { Controller, Get, Query } from '@nestjs/common';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { StaffTasksQuery, StaffTasksService } from './staff-tasks.service';

/** Sellers' (or managers') tasks by person and period. A team leader gets their own team only. */
@Roles('admin', 'manager', 'super_admin', 'closer')
@Controller('management/staff-tasks')
export class StaffTasksController {
  constructor(private readonly svc: StaffTasksService) {}

  @Get()
  summary(@CurrentUser() user: RequestUser, @Query() q: StaffTasksQuery) { return this.svc.summary(user, q); }

  @Get('list')
  list(@CurrentUser() user: RequestUser, @Query() q: StaffTasksQuery) { return this.svc.list(user, q); }
}
