import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { TaskService } from './task.service';
import { BulkTaskStatusDto, CreateTaskDto, UpdateTaskDto } from './dto/task.dto';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { Roles } from '../auth/guards';

@Controller('tasks')
export class TaskController {
  constructor(private service: TaskService) {}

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

  @Get('summary')
  summary(@CurrentUser() user: RequestUser) {
    return this.service.summary(user);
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
