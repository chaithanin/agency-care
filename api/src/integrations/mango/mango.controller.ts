import { Body, Controller, Get, Headers, Post, Query } from '@nestjs/common';
import { Public, Roles } from '../../auth/guards';
import { MangoService } from './mango.service';

/**
 * Mango ERP integration (PREPARED — inert until env is set).
 *  - Inbound push  (ERP → us):  @Public + Mango sync token  (units/projects/bookings/webhook)
 *  - Outbound pull (us → ERP):  internal admin (JWT + manager)  (status/probe/sync)
 */
@Controller('integrations/mango')
export class MangoController {
  constructor(private readonly svc: MangoService) {}

  // ── status — internal, no secrets exposed ──
  @Get('status')
  @Roles('admin', 'super_admin', 'manager')
  status() { return this.svc.status(); }

  /** Probe a Mango endpoint to discover real field names. base='service' (default) or 're'. */
  @Get('probe')
  @Roles('admin', 'super_admin', 'manager')
  probe(@Query('path') path: string, @Query('base') base: string, @Query() query: Record<string, string>) {
    const { path: _p, base: _b, ...params } = query ?? {};
    const kind = base === 're' ? 're' : 'service';
    return this.svc.probe(path || (kind === 're' ? 'api/Units' : 'Anywhere/Master/Customer_ReadList'), kind, params);
  }

  @Post('sync/customers')
  @Roles('admin', 'super_admin', 'manager')
  syncCustomers() { return this.svc.syncCustomers(); }

  @Post('sync/units')
  @Roles('admin', 'super_admin', 'manager')
  syncUnits() { return this.svc.syncUnits(); }

  @Post('sync/projects')
  @Roles('admin', 'super_admin', 'manager')
  syncProjects() { return this.svc.syncProjects(); }

  @Post('sync/bookings')
  @Roles('admin', 'super_admin', 'manager')
  syncBookings() { return this.svc.syncBookings(); }

  // ── inbound push (ERP → us) — public route, guarded by the Mango sync token ──
  @Public()
  @Get('health')
  health() { return { service: 'agency-care', integration: 'mango', ...this.svc.status() }; }

  @Public()
  @Post('units')
  units(@Headers('authorization') auth: string, @Body() body: { rows: Record<string, unknown>[] }) {
    this.svc.assertAuth(auth);
    return this.svc.upsertUnits(body?.rows ?? []);
  }

  @Public()
  @Post('projects')
  projects(@Headers('authorization') auth: string, @Body() body: { rows: Record<string, unknown>[] }) {
    this.svc.assertAuth(auth);
    return this.svc.upsertProjects(body?.rows ?? []);
  }

  @Public()
  @Post('bookings')
  bookings(@Headers('authorization') auth: string, @Body() body: { rows: Record<string, unknown>[] }) {
    this.svc.assertAuth(auth);
    return this.svc.upsertBookings(body?.rows ?? []);
  }

  @Public()
  @Post('webhook')
  webhook(@Headers('authorization') auth: string, @Body() body: { event: string; payload: Record<string, unknown> }) {
    this.svc.assertAuth(auth);
    return this.svc.handleWebhook(body?.event ?? '', body?.payload ?? {});
  }
}
