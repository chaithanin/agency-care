import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CallingService } from './calling.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('calls')
export class CallingController {
  constructor(private readonly svc: CallingService) {}

  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: Record<string, string>) {
    const { leadId, agencyId, direction, status, employeeId, deviceName, from, to, search, limit } = query ?? {};
    return this.svc.list(user, { leadId, agencyId, direction, status, employeeId, deviceName, from, to, search, limit });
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
    const { leadId, agencyId, direction, status, employeeId, deviceName, from, to, search } = query ?? {};
    return this.svc.stats(user, { leadId, agencyId, direction, status, employeeId, deviceName, from, to, search });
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
  async sureSync(@CurrentUser() user?: RequestUser) {
    const res = await this.svc.syncFromSureMdm();
    this.svc.audited(user?.id, 'update', undefined, {
      via: 'suremdm_sync', devices: res.devices, total: res.total, created: res.created, updated: res.updated, skipped: res.skipped,
    });
    return res;
  }
}
