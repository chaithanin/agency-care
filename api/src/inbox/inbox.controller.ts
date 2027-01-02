import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { CurrentUser, Roles, ExportOnly } from '../auth/guards';
import type { RequestUser } from '../common/current-user.decorator';
import { InboxService, ListQuery } from './inbox.service';
import { InboxBoardService } from './inbox-board.service';
import { InboxLeadService } from './inbox-lead.service';
import { HistoryQuery, InboxHistoryService } from './inbox-history.service';
import { InboxTaskDto } from './inbox.dto';
import { spaceOf } from './inbox.rules';

type Json = Record<string, unknown>;

/**
 * Unified Inbox (2026-12-08) and, since 2026-12-10, the Agency Inbox: the same routes, with `?space=agency`
 * on the ones that list chats (anything else is the Unified Inbox, as before). `sales` and `closer` are
 * admitted at the guard because an Online Sale holds role `sales` and the agencies' sellers hold either;
 * InboxSpaceService then decides on every route what each may see: the Unified Inbox is still Online
 * Sale's and managers' only, and a route about one chat asks about that chat's own inbox.
 */
@Roles('manager', 'admin', 'super_admin', 'sales', 'closer')
@Controller('online-sale/inbox')
export class InboxController {
  constructor(
    private readonly inbox: InboxService,
    private readonly board: InboxBoardService,
    private readonly past: InboxHistoryService,
    private readonly leads: InboxLeadService,
  ) {}

  @Get('setup')
  setup(@CurrentUser() user: RequestUser, @Query('space') space: string) { return this.inbox.setup(user, spaceOf(space)); }

  @Get('conversations')
  list(@CurrentUser() user: RequestUser, @Query() q: ListQuery) { return this.inbox.list(user, q); }

  /** One customer's chats, newest first, for the chat window of a deal (owner, 2026-12-09, request 52) */
  @Get('lead/:leadId/conversations')
  leadChats(@CurrentUser() user: RequestUser, @Param('leadId') leadId: string) { return this.leads.chats(user, leadId); }

  @Get('conversations/:id')
  open(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.inbox.open(user, id); }

  @Patch('conversations/:id')
  change(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Json) { return this.inbox.change(user, id, body); }

  @Delete('conversations/:id')
  remove(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.inbox.remove(user, id); }

  @Post('conversations/:id/reply')
  reply(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Json) { return this.inbox.send(user, id, body?.text); }

  @Post('conversations/:id/notes')
  note(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Json) { return this.inbox.note(user, id, body?.text); }

  @Post('conversations/:id/files')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 16 * 1024 * 1024 } }))
  sendFile(@CurrentUser() user: RequestUser, @Param('id') id: string, @UploadedFile() file: Express.Multer.File, @Body() body: Json) {
    return this.inbox.sendFile(user, id, file, body?.caption);
  }

  @Get('conversations/:id/files/:messageId')
  async file(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('messageId') messageId: string, @Res() res: Response) {
    const f = await this.inbox.file(user, id, messageId);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // what a stranger sent is shown only when it is a plain picture, sound, video or PDF
    res.setHeader('Content-Disposition', `${f.mime === 'application/octet-stream' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(f.buffer);
  }

  @Get('conversations/:id/templates')
  templates(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.inbox.templates(user, id); }

  @Post('conversations/:id/templates')
  sendTemplate(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Json) { return this.inbox.sendTemplate(user, id, body); }

  @Post('conversations/:id/draft')
  draft(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.inbox.draft(user, id); }

  @Post('conversations/:id/tasks')
  makeTask(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: InboxTaskDto) { return this.inbox.makeTask(user, id, dto); }

  @Post('conversations/:id/reminders')
  remind(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Json) { return this.inbox.remind(user, id, body); }

  @Get('calendar')
  calendar(@CurrentUser() user: RequestUser, @Query('month') month: string, @Query('space') space: string) { return this.inbox.calendar(user, month, spaceOf(space)); }

  @Get('history')
  history(@CurrentUser() user: RequestUser, @Query() q: HistoryQuery) { return this.past.list(user, q); }

  @ExportOnly()
  @Get('history/excel')
  async historyExcel(@CurrentUser() user: RequestUser, @Query() q: HistoryQuery, @Res() res: Response) {
    const buffer = await this.past.excel(user, q);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${spaceOf(q.space) === 'agency' ? 'agency' : 'unified'}-inbox-history.xlsx"`);
    res.send(buffer);
  }

  /** Our own accounts and their departments (owner, 2026-12-27: "By account, set once"); managers only. */
  @Get('accounts')
  accounts(@CurrentUser() user: RequestUser) { return this.inbox.accounts(user); }

  @Put('accounts/department')
  setAccountDepartment(@CurrentUser() user: RequestUser, @Body() body: Json) { return this.inbox.setAccountDepartment(user, body); }

  @Get('pipelines')
  pipelines(@CurrentUser() user: RequestUser, @Query('space') space: string) { return this.board.pipelines(user, space); }

  @Post('pipelines')
  createPipeline(@CurrentUser() user: RequestUser, @Body() body: Json) { return this.board.create(user, body); }

  @Put('pipelines/:id')
  savePipeline(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Json) { return this.board.save(user, id, body); }

  @Delete('pipelines/:id')
  removePipeline(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.board.remove(user, id); }

  @Get('pipelines/:id/cards')
  cards(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query('space') space: string) { return this.board.cards(user, id, space); }

  @Post('pipelines/:id/cards')
  addCard(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Json, @Query('space') space: string) { return this.board.add(user, id, body, space); }

  @Patch('cards/:id')
  moveCard(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Json) { return this.board.move(user, id, body?.stageId); }

  @Delete('cards/:id')
  takeOff(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.board.takeOff(user, id); }

  @Get('people')
  people(@CurrentUser() user: RequestUser, @Query('search') search: string, @Query('space') space: string) { return this.board.people(user, search, space); }
}
