import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { AdvertisingService } from './advertising.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('advertising-requests')
export class AdvertisingController {
  constructor(private readonly svc: AdvertisingService) {}

  @Get()
  list(@CurrentUser() user: RequestUser, @Query('stage') stage?: string, @Query('scope') scope?: string) {
    return this.svc.list(user, { stage, scope });
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.get(user, id); }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: any) { return this.svc.create(user, dto); }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: any) { return this.svc.update(user, id, dto); }

  @Post(':id/submit')
  submit(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.submit(user, id); }

  @Post(':id/approve')
  approve(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { note?: string }) { return this.svc.approve(user, id, body?.note); }

  @Post(':id/reject')
  reject(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { reason: string }) { return this.svc.reject(user, id, body?.reason); }

  /** Open the Management task for a request submitted before tasks were (owner, 2026-11-30). */
  @Post(':id/task')
  createTask(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.createTaskFor(user, id); }

  @Post(':id/status')
  status(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { stage: string }) { return this.svc.setStatus(user, id, body?.stage); }

  // ── Modules 2–5: lifecycle sub-records (budget / asset / execution / performance) ──
  @Get(':id/entries')
  listEntries(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query('kind') kind?: string) {
    return this.svc.listEntries(user, id, kind);
  }

  @Post(':id/entries')
  addEntry(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { kind: string; data: any }) {
    return this.svc.addEntry(user, id, body?.kind, body?.data);
  }

  @Patch('entries/:entryId')
  updateEntry(@CurrentUser() user: RequestUser, @Param('entryId') entryId: string, @Body() body: { data: any }) {
    return this.svc.updateEntry(user, entryId, body?.data);
  }

  @Delete('entries/:entryId')
  deleteEntry(@CurrentUser() user: RequestUser, @Param('entryId') entryId: string) {
    return this.svc.deleteEntry(user, entryId);
  }

  // ── Module 6: post-campaign evaluation ──
  @Put(':id/evaluation')
  evaluation(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: any) {
    return this.svc.saveEvaluation(user, id, body);
  }
}
