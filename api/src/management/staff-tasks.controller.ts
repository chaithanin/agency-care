import { Controller, Get, Query } from '@nestjs/common';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { StaffTasksQuery, StaffTasksService } from './staff-tasks.service';
import { TaskBoardService } from './task-board.service';

/** Sellers' (or managers') tasks by person and period. A team leader gets their own team only. */
@Roles('admin', 'manager', 'super_admin', 'closer')
@Controller('management/staff-tasks')
export class StaffTasksController {
  constructor(private readonly svc: StaffTasksService, private readonly board: TaskBoardService) {}

  @Get()
  summary(@CurrentUser() user: RequestUser, @Query() q: StaffTasksQuery) { return this.svc.summary(user, q); }

  /** With the buttons each card carries on every Management page (owner, 2026-12-15): Done, Comment, Attach. */
  @Get('list')
  async list(@CurrentUser() user: RequestUser, @Query() q: StaffTasksQuery) {
    const found = await this.svc.list(user, q);
    return { ...found, rows: await this.board.quickFor(user, found.rows) };
  }
}
