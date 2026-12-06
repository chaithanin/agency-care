import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CallingService } from './calling.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('calls')
export class CallingController {
  constructor(private readonly svc: CallingService) {}

  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: Record<string, string>) {
    const { leadId, agencyId, direction, status, employeeId, deviceName, from, to, search, limit, campaignId } = query ?? {};
    return this.svc.list(user, { leadId, agencyId, direction, status, employeeId, deviceName, from, to, search, limit, campaignId });
  }

  /** Numbers on more than one agency - why some calls stay unlinked, and what to fix. Managers only. */
  @Roles('admin', 'super_admin', 'manager')
  @Get('shared-numbers')
  sharedNumbers() {
    return this.svc.sharedAgencyNumbers();
  }

  /** Every call in the range counted per person, direction and status - the page's figures and ranking. */
  @Get('stats')
  stats(@CurrentUser() user: RequestUser, @Query() query: Record<string, string>) {
    const { leadId, agencyId, direction, status, employeeId, deviceName, from, to, search, campaignId } = query ?? {};
    return this.svc.stats(user, { leadId, agencyId, direction, status, employeeId, deviceName, from, to, search, campaignId });
  }

  // ── Call campaigns: a round of calls with one purpose, e.g. inviting agencies to a grand opening ──

  /** Every campaign (or only the open ones, `?active=1`) - everybody, to pick one when logging a call. */
  @Get('campaigns')
  campaigns(@Query('active') active?: string) {
    return this.svc.listCampaigns(active === '1' || active === 'true');
  }

  @Roles('admin', 'super_admin', 'manager')
  @Post('campaigns')
  createCampaign(@CurrentUser() user: RequestUser, @Body() body: any) {
    return this.svc.createCampaign(user, body ?? {});
  }

  @Roles('admin', 'super_admin', 'manager')
  @Patch('campaigns/:id')
  updateCampaign(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: any) {
    return this.svc.updateCampaign(user, id, body ?? {});
  }

  /** Who called whom for this campaign, and what they said. Sales see their own calls; managers everyone. */
  @Get('campaigns/:id/report')
  campaignReport(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query() query: Record<string, string>) {
    const { employeeId, from, to } = query ?? {};
    return this.svc.campaignReport(user, id, { employeeId, from, to });
  }

  /** Put a call in a campaign (or take it out, campaignId null), with the answer. Its maker or a manager. */
  @Patch(':id/campaign')
  tagCall(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: any) {
    return this.svc.tagCall(user, id, body ?? {});
  }

  @Post()
  log(@CurrentUser() user: RequestUser, @Body() body: any) { return this.svc.log(user, body ?? {}); }

  /** Future AI pipeline attaches transcript/summary/key-points/follow-up/action-items here. */
  @Patch(':id/ai')
  saveAi(@Param('id') id: string, @Body() body: any, @CurrentUser() user?: RequestUser) { return this.svc.saveAi(id, body ?? {}, user?.id); }

  // ── SureMDM call-log source (PREPARED — inert until env set) ──
  @Get('suremdm/status')
  @Roles('admin', 'super_admin', 'manager')
  sureStatus() { return this.svc.sureStatus(); }

  @Get('suremdm/probe')
  @Roles('admin', 'super_admin', 'manager')
  sureProbe(@Query('path') path: string, @Query() query: Record<string, string>) {
    const { path: _p, ...params } = query ?? {};
    return this.svc.sureProbe(path || 'api/device/calllog', params);
  }

  @Post('suremdm/sync')
  @Roles('admin', 'super_admin', 'manager')
  sureSync(@CurrentUser() user?: RequestUser) { return this.svc.syncFromSureMdm(user?.id); }
}
