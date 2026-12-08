import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../../auth/guards';
import type { RequestUser } from '../../common/current-user.decorator';
import { CreateTaskDto } from '../../task/dto/task.dto';
import { MetaConnectionService } from './meta-connection.service';
import { MetaLeadsService } from './meta-leads.service';
import { MetaWhatsAppService } from './meta-whatsapp.service';
import { MetaReceivingService } from './meta-receiving.service';

/**
 * Settings → Integrations → Meta (owner, 2026-11-26). Marketing and managers see the state and the
 * asset list; administrators paste the token, choose the assets and disconnect.
 */
@Controller('integrations/meta')
export class MetaController {
  constructor(
    private readonly meta: MetaConnectionService,
    private readonly leads: MetaLeadsService,
    private readonly whatsapp: MetaWhatsAppService,
    private readonly receiving: MetaReceivingService,
  ) {}

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Get('status')
  status() {
    return this.meta.status();
  }

  /** The token arrives once, in the body, over HTTPS; it is never sent back. */
  @Roles('admin', 'super_admin')
  @Put('token')
  saveToken(@CurrentUser() user: RequestUser, @Body() body: { token?: unknown }) {
    return this.meta.saveToken(user.id, body?.token);
  }

  @Roles('admin', 'super_admin', 'manager')
  @Post('test')
  test(@CurrentUser() user: RequestUser) {
    return this.meta.test(user?.id);
  }

  @Roles('admin', 'super_admin')
  @Post('discover')
  discover(@CurrentUser() user: RequestUser) {
    return this.meta.discover(user.id);
  }

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Get('assets')
  assets() {
    return this.meta.assets();
  }

  @Roles('admin', 'super_admin')
  @Patch('assets/:id')
  updateAsset(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { enabled?: unknown; label?: unknown }) {
    return this.meta.updateAsset(user.id, id, body);
  }

  /** Which WhatsApp accounts and Pages send their messages here, as Meta has it now (2026-12-08). */
  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Get('receiving')
  receivingStatus() {
    return this.receiving.status();
  }

  /** Link one to the app, or take the link away. These two change something at Meta. */
  @Roles('admin', 'super_admin')
  @Post('receiving/:id')
  startReceiving(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.receiving.start(user.id, id);
  }

  @Roles('admin', 'super_admin')
  @Delete('receiving/:id')
  stopReceiving(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.receiving.stop(user.id, id);
  }

  /** Lead Ads leads as they arrived, and what each became (phase 2). */
  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Get('leads')
  leadList(@Query('days') days?: string, @Query('outcome') outcome?: string) {
    return this.leads.list({ days, outcome });
  }

  /** Read the enabled Pages' forms now; `days` (1-90) reads back that far. Administrators only. */
  @Roles('admin', 'super_admin')
  @Post('leads/read')
  readLeads(@CurrentUser() user: RequestUser, @Body() body: { days?: number }) {
    return this.leads.poll(user.id, Number(body?.days) || undefined);
  }

  /** WhatsApp inbox (phase 2): conversations on the enabled business numbers. */
  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Get('whatsapp')
  waConversations() {
    return this.whatsapp.conversations();
  }

  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Get('whatsapp/:waId')
  waThread(@CurrentUser() user: RequestUser, @Param('waId') waId: string) {
    return this.whatsapp.thread(waId, user);
  }

  /** Make a customer's message into a task (owner, 2026-12-07). Writes nothing to Meta. */
  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Post('whatsapp/messages/:id/task')
  waTask(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: CreateTaskDto) {
    return this.whatsapp.makeTask(user, id, dto);
  }

  /** A reply inside 24 hours. Refused unless META_WA_REPLIES_ENABLED=true on the server. */
  @Roles('admin', 'super_admin', 'manager', 'marketing')
  @Post('whatsapp/:waId/reply')
  waReply(@CurrentUser() user: RequestUser, @Param('waId') waId: string, @Body() body: { text?: unknown }) {
    return this.whatsapp.reply(user.id, waId, body?.text);
  }

  @Roles('admin', 'super_admin')
  @Delete('connection')
  disconnect(@CurrentUser() user: RequestUser) {
    return this.meta.disconnect(user.id);
  }
}
