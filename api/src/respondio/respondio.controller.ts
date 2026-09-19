import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { RespondIoService } from './respondio.service';
import { LinkContactDto } from './dto';
import { Roles } from '../auth/guards';

// Manager-only feature (view + actions), server-enforced via @Roles at the class level. @Roles decides
// on user.role — the app's real role, not the UI role switcher.
@Roles('admin', 'manager', 'super_admin')
@Controller('respondio')
export class RespondIoController {
  constructor(private readonly svc: RespondIoService) {}

  @Get('status')
  status() { return this.svc.status(); }

  @Get('contacts')
  contacts(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('source') source?: string,
    @Query('matched') matched?: string,
  ) {
    return this.svc.contacts({ search, status, source, matched });
  }

  @Get('contacts/:id')
  contact(@Param('id', ParseIntPipe) id: number) { return this.svc.contactDetail(id); }

  @Get('contacts/:id/messages')
  messages(@Param('id', ParseIntPipe) id: number) { return this.svc.contactMessages(id); }

  @Post('contacts/:id/link')
  @Roles('admin', 'manager', 'super_admin')
  link(@Param('id', ParseIntPipe) id: number, @Body() dto: LinkContactDto) { return this.svc.manualLink(id, dto); }

  @Delete('contacts/:id/link')
  @Roles('admin', 'manager', 'super_admin')
  unlink(@Param('id', ParseIntPipe) id: number) { return this.svc.unlink(id); }

  @Post('sync')
  @Roles('admin', 'manager', 'super_admin')
  sync() { return this.svc.sync(); }

  @Get('sync-runs')
  syncRuns() { return this.svc.syncRuns(); }

  // Conversation history for one Lead (used by the Lead "Conversations" tab)
  @Get('leads/:leadId/conversations')
  leadConversations(@Param('leadId') leadId: string) { return this.svc.leadConversations(leadId); }
}
