import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { ManagementService } from './management.service';
import { TaskExtrasService } from './task-extras.service';
import { TaskBoardService } from './task-board.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('management')
export class ManagementController {
  constructor(
    private readonly svc: ManagementService, private readonly extras: TaskExtrasService,
    /** The buttons on each card (owner, 2026-12-15): Home's urgent tasks and My task plan carry them too. */
    private readonly board: TaskBoardService,
  ) {}

  @Get('categories')
  categories() { return this.svc.categories(); }

  @Get('dashboard')
  @Roles('admin', 'manager', 'super_admin', 'closer')
  async dashboard(@CurrentUser() user: RequestUser) {
    const d = await this.svc.dashboard(user);
    return { ...d, urgent: await this.board.quickFor(user, await this.extras.add(d.urgent)) };
  }

  @Get('team')
  @Roles('admin', 'manager', 'super_admin', 'closer')
  team(@CurrentUser() user: RequestUser) { return this.svc.teamFor(user); }

  @Get('tasks')
  list(@CurrentUser() user: RequestUser, @Query('filter') filter?: string, @Query('search') search?: string, @Query('employeeId') employeeId?: string) {
    return this.svc.list(user, filter ?? 'all', search ?? '', employeeId ?? '');
  }

  @Get('my-tasks')
  async myTasks(@CurrentUser() user: RequestUser) { return this.board.quickFor(user, await this.extras.add(await this.svc.myTasks(user))); }

  /**
   * One task. It also carries the quick buttons this person may press on it (`quick`, `canComment`,
   * `canAttach`, the same TaskBoardService.quickFor the cards use), for the Update box any list opens
   * (owner, 2026-12-30: "add button to easily change task status from here … from all reports view
   * interface"; web/src/components/task/TaskQuickUpdate.tsx).
   */
  @Get('tasks/:id')
  async get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    const t = await this.svc.get(user, id);
    const [[more], [withButtons]] = await Promise.all([this.extras.add([t]), this.board.quickFor(user, [t])]);
    return { ...(withButtons ?? t), firstDue: more.firstDue, lastWritten: more.lastWritten };
  }

  /** The conversation on a task. Same read rule as the task itself. */
  @Get('tasks/:id/comments')
  comments(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.comments(user, id); }

  /** `mentions`: the user ids named with @ - each is asked for an answer (owner, 2026-12-05). */
  @Post('tasks/:id/comments')
  addComment(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { body?: string; mentions?: string[] }) {
    return this.svc.addComment(user, id, body?.body ?? '', { mentions: body?.mentions });
  }

  /** Everything that happened to the task, with who and when. Same read rule as the task. */
  @Get('tasks/:id/history')
  history(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.history(user, id); }

  /** Nudge the assignee. The nudge is written into the thread, not only sent. */
  @Post('tasks/:id/remind')
  remind(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { note?: string }) {
    return this.svc.remind(user, id, body?.note);
  }

  @Post('tasks')
  assign(@CurrentUser() user: RequestUser, @Body() body: any) { return this.svc.assign(user, body); }

  @Post('tasks/:id/start')
  start(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.start(user, id); }

  @Post('tasks/:id/waiting')
  waiting(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { reason?: string }) { return this.svc.setWaiting(user, id, body?.reason); }

  @Post('tasks/:id/submit')
  submit(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.submit(user, id); }

  @Post('tasks/:id/approve')
  @Roles('admin', 'manager', 'super_admin')
  approve(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.approve(user, id); }

  @Post('tasks/:id/reject')
  @Roles('admin', 'manager', 'super_admin')
  reject(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { reason: string }) {
    return this.svc.reject(user, id, body?.reason);
  }

  /**
   * Decide the record a task was opened for, from the task (owner, 2026-11-30) - for an approval
   * request, approve or reject it. No @Roles on purpose: the approver may be a closer, and who may
   * decide is the record's own rule, checked in its service (the approver, and nobody else).
   */
  @Post('tasks/:id/decide')
  decide(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { action: 'approve' | 'reject'; note?: string; completion?: unknown }) {
    // approve carries the completion report (what happened, result) - task/task-completion.rules.ts
    return this.svc.decideRecord(user, id, body?.action, body?.note, body?.completion);
  }

  @Patch('tasks/:id/checklist')
  checklist(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { index: number }) {
    return this.svc.toggleChecklist(user, id, Number(body?.index));
  }

  @Patch('tasks/:id/report')
  report(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.svc.saveReport(user, id, body ?? {});
  }

  // Report photo/attachment upload → { url, name }
  @Post('tasks/upload')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }))
  upload(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('A file is required');
    return this.svc.uploadAttachment({ buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype });
  }

  @Patch('tasks/:id/reassign')
  @Roles('admin', 'manager', 'super_admin')
  reassign(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: any) {
    return this.svc.reassign(user, id, body);
  }
}
