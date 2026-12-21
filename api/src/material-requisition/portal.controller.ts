import {
  Body, CanActivate, Controller, ExecutionContext, Get, Headers, HttpCode, Injectable, NotFoundException, Param, Patch, Post, Query,
  Res, UseGuards, createParamDecorator,
} from '@nestjs/common';
import { Roles } from '../auth/guards';
import { ExternalAllowed } from '../common/external-access.guard';
import { portalEnabled } from '../booking-sync/booking-sso.rules';
import { PortalActor, PortalService } from './portal.service';

/**
 * Off (404, as if the route did not exist) until AGENCY_PORTAL_ENABLED is set. Then: only an active agency
 * account that belongs to an agency and to a Booking login passes, and the controller gets that account's
 * agency from here — it never reads one from a request.
 */
@Injectable()
export class AgencyPortalGuard implements CanActivate {
  constructor(private readonly portal: PortalService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (!portalEnabled()) throw new NotFoundException();
    const req = ctx.switchToHttp().getRequest();
    req.portalActor = await this.portal.actor(req.user?.id);
    return true;
  }
}

export const Portal = createParamDecorator((_d: unknown, ctx: ExecutionContext): PortalActor => ctx.switchToHttp().getRequest().portalActor);

/**
 * The agency's API. Three independent gates, so that no one of them is the only thing standing:
 * the role (`@Roles`), the Default-Deny allowlist (`@ExternalAllowed`) and this guard.
 */
@ExternalAllowed()
@Roles('agency_user')
@UseGuards(AgencyPortalGuard)
@Controller('agency-portal/v1')
export class PortalController {
  constructor(private readonly svc: PortalService) {}

  @Get('projects')
  projects(@Portal() a: PortalActor) { return this.svc.projects(a); }

  @Get('materials')
  materials(@Portal() a: PortalActor, @Query('projectCode') projectCode?: string) { return this.svc.catalogue(a, projectCode); }

  @Get('requisitions')
  list(@Portal() a: PortalActor, @Query('stage') stage?: string) { return this.svc.list(a, stage); }

  @Post('requisitions')
  async create(@Portal() a: PortalActor, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: { status(c: number): unknown }) {
    const out = await this.svc.create(a, body, key);
    res.status(out.created ? 201 : 200);
    return out.request;
  }

  @Get('requisitions/:id')
  get(@Portal() a: PortalActor, @Param('id') id: string) { return this.svc.get(a, id); }

  @Patch('requisitions/:id')
  update(@Portal() a: PortalActor, @Param('id') id: string, @Body() body: unknown) { return this.svc.update(a, id, body); }

  @HttpCode(200) @Post('requisitions/:id/submit')
  submit(@Portal() a: PortalActor, @Param('id') id: string) { return this.svc.submit(a, id); }

  @HttpCode(200) @Post('requisitions/:id/cancel')
  cancel(@Portal() a: PortalActor, @Param('id') id: string) { return this.svc.cancel(a, id); }

  @HttpCode(200) @Post('requisitions/:id/receive')
  receive(@Portal() a: PortalActor, @Param('id') id: string) { return this.svc.receive(a, id); }

  @Post('requisitions/:id/copy')
  copy(@Portal() a: PortalActor, @Param('id') id: string) { return this.svc.copy(a, id); }
}
