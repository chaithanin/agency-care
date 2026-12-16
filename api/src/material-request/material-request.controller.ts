import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { MaterialRequestService } from './material-request.service';

/**
 * Marketing Material Requests.
 *
 * Internal accounts only, for the whole controller: these are the company's requests on an
 * agency's behalf, and an agency-side login has no business reading what another agency was
 * given. Who may do what beyond that is decided per request in the service, from `user.role` and
 * the employee's position - a role list on each route could not express "the person who wrote
 * it" or "the Agency Support position".
 */
@UseGuards(InternalOnlyGuard)
@InternalSection('Marketing material requests')
@Controller('material-requests')
export class MaterialRequestController {
  constructor(private readonly svc: MaterialRequestService) {}

  @Get('options')
  async options(@CurrentUser() user: RequestUser) {
    return this.svc.options(await this.svc.actorOf(user));
  }

  @Get()
  async list(
    @CurrentUser() user: RequestUser,
    @Query('stage') stage?: string, @Query('scope') scope?: string, @Query('agencyId') agencyId?: string,
    @Query('from') from?: string, @Query('to') to?: string,
  ) {
    return this.svc.list(await this.svc.actorOf(user), { stage, scope, agencyId, from, to });
  }

  @Get(':id')
  async get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.get(await this.svc.actorOf(user), id);
  }

  @Get(':id/stock')
  async stock(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query('locationId') locationId?: string) {
    return this.svc.stockCheck(await this.svc.actorOf(user), id, locationId ?? '');
  }

  @Post()
  async create(@CurrentUser() user: RequestUser, @Body() body: Record<string, unknown>) {
    return this.svc.create(await this.svc.actorOf(user), body ?? {});
  }

  @Patch(':id')
  async update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.svc.update(await this.svc.actorOf(user), id, body ?? {});
  }

  @Post(':id/submit')
  async submit(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.submit(await this.svc.actorOf(user), id);
  }

  @Post(':id/approve')
  async approve(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { note?: string }) {
    return this.svc.approve(await this.svc.actorOf(user), id, body?.note);
  }

  @Post(':id/reject')
  async reject(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.svc.reject(await this.svc.actorOf(user), id, body?.reason);
  }

  @Post(':id/cancel')
  async cancel(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.svc.cancel(await this.svc.actorOf(user), id, body?.reason);
  }

  /** Open the Management task for a request submitted before tasks were (owner, 2026-11-30). */
  @Post(':id/task')
  async createTask(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.createTaskFor(await this.svc.actorOf(user), id);
  }

  @Post(':id/deliver')
  async deliver(
    @CurrentUser() user: RequestUser, @Param('id') id: string,
    @Body() body: { locationId?: string; receivedBy?: string; deliveredBy?: string; note?: string },
  ) {
    return this.svc.deliver(await this.svc.actorOf(user), id, body ?? {});
  }
}
