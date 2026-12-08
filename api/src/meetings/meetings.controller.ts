import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { MeetingsService } from './meetings.service';

/**
 * Meetings: agenda, minutes and action items (Management page, owner 2026-11-30).
 *
 * Reads: any signed-in account. Writes have no `@Roles` on purpose - the rule includes a POSITION
 * (Agency Support Manager / Businessman) that `@Roles` cannot see - so each one calls
 * `assertCanManageRecords` in the service. Files go through `/attachments/meeting/:id`.
 */
@Controller('meetings')
export class MeetingsController {
  constructor(private readonly svc: MeetingsService) {}

  @Get('types')
  types() { return this.svc.types(); }

  @Get('agenda-topics')
  agendaTopics() { return this.svc.agendaTopics(); }

  /** Declared above `:id` so "access" is never read as a meeting id. */
  @Get('access')
  access(@CurrentUser() user: RequestUser) { return this.svc.access(user); }

  @Get()
  list(
    @CurrentUser() user: RequestUser, @Query('type') type?: string, @Query('search') search?: string,
    @Query('from') from?: string, @Query('to') to?: string,
  ) {
    return this.svc.list(user, { type, search, from, to });
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.get(user, id); }

  /** This week's agency plans and last week's figures, for the Monday meeting. */
  @Get(':id/briefing')
  briefing(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.briefing(user, id); }

  /** Anybody signed in may bring a topic; the service checks who may change or remove one. */
  @Post(':id/agenda-items')
  addAgendaItem(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.svc.addAgendaItem(user, id, body ?? {});
  }

  @Patch(':id/agenda-items/:itemId')
  updateAgendaItem(
    @CurrentUser() user: RequestUser, @Param('id') id: string, @Param('itemId') itemId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.svc.updateAgendaItem(user, id, itemId, body ?? {});
  }

  @Delete(':id/agenda-items/:itemId')
  removeAgendaItem(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('itemId') itemId: string) {
    return this.svc.removeAgendaItem(user, id, itemId);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: Record<string, unknown>) {
    return this.svc.create(user, body ?? {});
  }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.svc.update(user, id, body ?? {});
  }

  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.remove(user, id); }

  @Post(':id/action-items')
  addActionItem(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.svc.addActionItem(user, id, body ?? {});
  }

  @Patch(':id/action-items/:itemId')
  updateActionItem(
    @CurrentUser() user: RequestUser, @Param('id') id: string, @Param('itemId') itemId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.svc.updateActionItem(user, id, itemId, body ?? {});
  }

  @Delete(':id/action-items/:itemId')
  removeActionItem(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('itemId') itemId: string) {
    return this.svc.removeActionItem(user, id, itemId);
  }

  /**
   * Store the task an action item became. The page creates the task with `POST /management/tasks`
   * first and sends its id here; a second link is refused (409) with the id already stored.
   */
  @Post(':id/action-items/:itemId/task')
  linkTask(
    @CurrentUser() user: RequestUser, @Param('id') id: string, @Param('itemId') itemId: string,
    @Body() body: { taskId?: unknown },
  ) {
    return this.svc.linkTask(user, id, itemId, body?.taskId);
  }
}
