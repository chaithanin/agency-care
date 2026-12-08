import { Controller, Get, Query } from '@nestjs/common';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { MgmtSearchQuery, MgmtSearchService } from './mgmt-search.service';
import { BoardQuery, TaskBoardService } from './task-board.service';

/**
 * The board searched and shown as a list, a calendar or a pipeline. No `@Roles` on these three, as on
 * the board's own list: somebody who is not a manager gets the tasks they are on.
 */
@Controller('management/board')
export class TaskBoardController {
  constructor(private readonly svc: TaskBoardService) {}

  @Get()
  list(@CurrentUser() user: RequestUser, @Query() q: BoardQuery) { return this.svc.list(user, q); }

  @Get('calendar')
  calendar(@CurrentUser() user: RequestUser, @Query() q: BoardQuery & { start?: string; end?: string }) { return this.svc.calendar(user, q); }

  @Get('pipeline')
  pipeline(@CurrentUser() user: RequestUser, @Query() q: BoardQuery) { return this.svc.pipeline(user, q); }

  /** For the Team page, so for the roles that have it. */
  @Get('team-days')
  @Roles('admin', 'manager', 'super_admin', 'closer')
  teamDays(@CurrentUser() user: RequestUser, @Query('from') from?: string, @Query('to') to?: string) { return this.svc.teamDays(user, { from, to }); }
}

/** The search box on Management home, for the roles that have that page. */
@Controller('management/search')
export class MgmtSearchController {
  constructor(private readonly svc: MgmtSearchService) {}

  @Get()
  @Roles('admin', 'manager', 'super_admin', 'closer')
  search(@CurrentUser() user: RequestUser, @Query() q: MgmtSearchQuery) { return this.svc.search(user, q); }
}
