import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { TaskService } from './task.service';
import { AssignedByMeService } from './assigned-by-me.service';
import { BulkTaskStatusDto, CreateTaskDto, CreateTeamRequestDto, UpdateTaskDto } from './dto/task.dto';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { Roles } from '../auth/guards';

@Controller('tasks')
export class TaskController {
  constructor(private service: TaskService, private assigned: AssignedByMeService) {}

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateTaskDto) {
    return this.service.create(user, dto);
  }

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('status') status?: string,
    @Query('assignedToId') assignedToId?: string,
    @Query('agencyId') agencyId?: string,
    @Query('tag') tag?: string,
    @Query('customerName') customerName?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.list(user, { status, assignedToId, agencyId, tag, customerName, from, to });
  }

  /**
   * The tiles above My Day & Tasks count what the view under them shows (owner, 2027-01-01): the
   * page sends the view's own filters - the person on screen and their days on Today, the list's on
   * Tasks, `createdBy=me` + `people` on Assigned by me. None: the list's default, as before. Every
   * one only narrows what this person may list (TaskService.summary, task-view.ts).
   */
  @Get('summary')
  summary(
    @CurrentUser() user: RequestUser,
    @Query('assignedToId') assignedToId?: string,
    @Query('agencyId') agencyId?: string,
    @Query('tag') tag?: string,
    @Query('customerName') customerName?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('createdBy') createdBy?: string,
    @Query('people') people?: string,
  ) {
    return this.service.summary(user, { assignedToId, agencyId, tag, customerName, from, to, createdBy, people });
  }

  /**
   * The tasks I gave to other people, with each person's open / late / done (owner, 2027-01-01) - the
   * Assigned by me tab. Only ever the caller's own: there is no parameter for whose. Declared before
   * the `:id` route, which would swallow it.
   */
  @Get('assigned-by-me')
  assignedByMe(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('people') people?: string,
    @Query('status') status?: string,
  ) {
    return this.assigned.list(user, { from, to, people, status });
  }

  /** Whether this person may keep a task between them and the manager above them, and who that is. */
  @Get('visibility')
  visibility(@CurrentUser() user: RequestUser) {
    return this.service.visibilityChoice(user);
  }

  /**
   * Requests about an agency sent to staff (owner, 2026-12-08): every one this person may see, with
   * who has done theirs. No role list: the service shows each person their own. Declared before the
   * `:id` route, which would swallow it.
   */
  @Get('team-requests')
  teamRequests(@CurrentUser() user: RequestUser) {
    return this.service.teamRequests(user);
  }

  /** Send one. Who may be given a task by whom is the rule of `POST /tasks`. */
  @Post('team-requests')
  createTeamRequest(@CurrentUser() user: RequestUser, @Body() dto: CreateTeamRequestDto) {
    return this.service.createTeamRequest(user, dto);
  }

  /**
   * Done or Cancelled for several tasks at once (2026-12-03). No role list of its own: each task is
   * judged by the same rule as PATCH /tasks/:id, so nobody can do here what they could not do there.
   */
  @Post('bulk-status')
  bulkStatus(@CurrentUser() user: RequestUser, @Body() dto: BulkTaskStatusDto) {
    return this.service.bulkStatus(user, dto);
  }

  /** ดูว่าการเตือนงานค้าง 09:00 จะส่งหาใครบ้าง — ไม่ส่งข้อความจริง */
  @Roles('admin', 'manager', 'super_admin')
  @Get('reminder-preview')
  reminderPreview(@Query('date') date?: string) {
    return this.service.sendDailyTaskReminders(date, true);
  }

  /**
   * One task, for the Activity panel the Sale Plan and other screens open (2026-11-18).
   *
   * The panel asked for `GET /tasks/:id`, and the route did not exist: clicking a task on the
   * Sale Plan showed "Couldn't load activity details. Cannot GET /api/tasks/...". Declared after
   * the fixed paths (`summary`, `reminder-preview`) so it cannot swallow them.
   */
  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.get(user, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: UpdateTaskDto) {
    return this.service.update(user, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.delete(user, id);
  }

  // Admin: trigger AI task generation manually
  @Roles('admin', 'manager')
  @Post('ai-generate')
  aiGenerate() {
    return this.service.createAiTasksForStaleAgencies();
  }
}
