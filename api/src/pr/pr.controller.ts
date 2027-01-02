import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { PrService, CreatePrDto, UpdatePrDto, PrStatus } from './pr.service';
import { Roles, ExportOnly } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('pr')
export class PrController {
  constructor(private service: PrService) {}

  @Get('dashboard')
  dashboard(@CurrentUser() user: RequestUser) {
    return this.service.dashboard(user.activeRole ?? user.role, user.id);
  }

  // The Approver picker - any signed-in user (a salesperson writes PRs too). Before ':id'.
  // Only people who may approve this requester's PR (owner, 2026-12-01): the caller's for a new PR,
  // the raiser's with ?prId= (the edit form).
  @Get('approver-options')
  @Roles()
  approverOptions(@CurrentUser() user: RequestUser, @Query('prId') prId?: string) {
    return this.service.approverOptions(user.id, prId || null);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreatePrDto) {
    return this.service.create(user.id, dto);
  }

  @Get()
  findAll(
    @CurrentUser() user: RequestUser,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('department') department?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.findAll({
      userId: user.id,
      userRole: user.activeRole ?? user.role,
      employeeId: user.employeeId,
      status, priority, department, from, to, search,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 50,
    });
  }

  @ExportOnly()
  @Get('export')
  @Roles('admin', 'closer')
  exportData(@Query('status') status?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.service.exportData({ status, from, to });
  }

  @Get(':id')
  findOne(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    // every role held, so the page is told what this viewer may decide (PrService.findOne)
    return this.service.findOne(id, user.id, user.activeRole ?? user.role, user);
  }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: UpdatePrDto) {
    return this.service.update(id, user.id, user.activeRole ?? user.role, dto);
  }

  @Patch(':id/status')
  changeStatus(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() body: { status: PrStatus; note?: string },
  ) {
    // the active role still decides data scoping; approving looks at every role held (canApprovePr)
    return this.service.changeStatus(id, user.id, user.activeRole ?? user.role, body.status, body.note, user);
  }

  /** Open the Management task for an older PR that has none (nothing is backfilled). */
  @Post(':id/task')
  createTask(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.createTaskFor(user, id);
  }

  @Post(':id/comments')
  addComment(
    @CurrentUser() user: RequestUser,
    @Param('id') prId: string,
    @Body() body: { message: string },
  ) {
    return this.service.addComment(prId, user.id, body.message);
  }

  @Patch(':id/checklists/:checklistId')
  toggleChecklist(
    @CurrentUser() user: RequestUser,
    @Param('id') prId: string,
    @Param('checklistId') checklistId: string,
    @Body() body: { isDone: boolean },
  ) {
    return this.service.toggleChecklist(prId, checklistId, user.id, body.isDone);
  }

  @Post(':id/items')
  addItem(
    @CurrentUser() user: RequestUser,
    @Param('id') prId: string,
    @Body() body: { name: string; detail?: string; qty: number; unit?: string; budget?: number; neededBy?: string; stockLocationId?: string; itemCode?: string },
  ) {
    return this.service.addItem(prId, user.id, body);
  }

  @Delete(':id/items/:itemId')
  removeItem(@CurrentUser() user: RequestUser, @Param('id') prId: string, @Param('itemId') itemId: string) {
    return this.service.removeItem(prId, itemId, user.id);
  }

  @Post(':id/attachments')
  addAttachment(
    @CurrentUser() user: RequestUser,
    @Param('id') prId: string,
    @Body() body: { fileName: string; fileUrl: string; fileSize?: number; mimeType?: string },
  ) {
    return this.service.addAttachment(prId, user.id, body);
  }

  @Delete(':id/attachments/:attId')
  deleteAttachment(
    @CurrentUser() user: RequestUser,
    @Param('id') prId: string,
    @Param('attId') attId: string,
  ) {
    return this.service.deleteAttachment(prId, attId, user.id, user.activeRole ?? user.role);
  }
}
