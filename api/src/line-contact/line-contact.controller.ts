import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { LineContactService } from './line-contact.service';
import { AddRoleDto, AddTagDto, AudienceQueryDto } from './dto';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

// Every mutating action is authorised inside the service (server-side, on user.role) — the UI never
// decides. Reads are the caller's sight (owner, 2026-12-10): a manager reads every contact, anyone
// else the contacts linked to their own customers and agencies. The counters are counts, for all.
@Controller('line-contacts')
export class LineContactController {
  constructor(private readonly svc: LineContactService) {}

  @Get('counters')
  counters() { return this.svc.counters(); }

  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('search') search?: string,
    @Query('type') type?: string,
    @Query('status') status?: string,
    @Query('project') project?: string,
    @Query('agencyId') agencyId?: string,
    @Query('assignedSellerId') assignedSellerId?: string,
  ) {
    return this.svc.list(user, { search, type, status, project, agencyId, assignedSellerId });
  }

  @Get(':id')
  detail(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.detail(id, user); }

  @Get(':id/possible-leads')
  possibleLeads(@CurrentUser() user: RequestUser, @Param('id') id: string) { return this.svc.possibleLeads(id, user); }

  @Post(':id/roles')
  addRole(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: AddRoleDto) {
    return this.svc.addRole(user, id, dto);
  }

  @Delete(':id/roles/:roleId')
  removeRole(@CurrentUser() user: RequestUser, @Param('id') id: string, @Param('roleId') roleId: string) {
    return this.svc.removeRole(user, id, roleId);
  }

  @Post('tags')
  addTag(@CurrentUser() user: RequestUser, @Body() dto: AddTagDto) {
    return this.svc.addTag(user, dto.ids, dto.tag);
  }

  /** Live recipient count for step 1 / Custom Selection. */
  @Post('audience/count')
  audienceCount(@CurrentUser() user: RequestUser, @Body() dto: AudienceQueryDto) {
    return this.svc.audienceCount(user, dto);
  }

  /** Full recipient list for the step-3 preview / "View Recipient List". */
  @Post('audience/preview')
  audiencePreview(@CurrentUser() user: RequestUser, @Body() dto: AudienceQueryDto) {
    return this.svc.resolveAudience(user, dto);
  }
}
