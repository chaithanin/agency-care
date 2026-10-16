import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { HoldingService } from './holding.service';
import { RefundService } from './refund.service';

/**
 * Holding Unit Management (spec 2026-10-14), phase 1.
 *
 * No `@Roles` on the class: every route resolves the caller to an actor and the service decides
 * from `user.role` what they may see — a seller their own holdings, a manager all of them, and an
 * agency account none, which is said rather than returned as an empty list. That check cannot live
 * in `@Roles`, because RolesGuard lets manager and super_admin through every list it is given.
 */
@UseGuards(JwtAuthGuard)
@Controller('holdings')
export class HoldingController {
  constructor(private readonly svc: HoldingService, private readonly refunds: RefundService) {}

  /** MUST stay above `@Get(':id')`, or Nest reads 'summary' as a holding id. */
  @Get('summary')
  async summary(@CurrentUser() user: RequestUser, @Query('project') project?: string) {
    return this.svc.summary(await this.svc.actorOf(user), { project });
  }

  /**
   * The six reports (section 11). Above `@Get(':id')`, like `summary`, or Nest reads the report
   * name as a holding id.
   */
  @Get('reports/:name')
  async report(
    @CurrentUser() user: RequestUser,
    @Param('name') name: string,
    @Query() q: Record<string, string>,
  ) {
    return this.svc.report(await this.svc.actorOf(user), name, q);
  }

  @Get()
  async list(@CurrentUser() user: RequestUser, @Query() q: Record<string, string>) {
    return this.svc.list(await this.svc.actorOf(user), q);
  }

  @Get(':id')
  async get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.get(await this.svc.actorOf(user), id);
  }

  @Post()
  async create(@CurrentUser() user: RequestUser, @Body() dto: Parameters<HoldingService['create']>[1]) {
    return this.svc.create(await this.svc.actorOf(user), dto);
  }

  @Get(':id/follow-ups')
  async followUps(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    // the access check lives in get(), so asking for the holding first is the check
    await this.svc.get(await this.svc.actorOf(user), id);
    return this.svc.listFollowUps(id);
  }

  /**
   * Record what happened — which is what completes a follow-up (section 4). The id here is the
   * FOLLOW-UP's, not the holding's, so it sits under its own path.
   */
  @Patch('follow-ups/:id')
  async recordFollowUp(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: { result: string; method?: string; customerFeedback?: string; probability?: number; nextAction?: string; nextActionDue?: string; note?: string },
  ) {
    return this.svc.recordFollowUp(await this.svc.actorOf(user), id, dto);
  }

  // ── the refund workflow (section 7). Declared above `:id/...` paths of the same shape. ──
  @Get(':id/refunds')
  async refundHistory(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    // asking for the holding IS the access check
    await this.svc.get(await this.svc.actorOf(user), id);
    return this.refunds.list(id);
  }

  @Post(':id/refunds')
  async requestRefund(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: { customerReason: string; requestedAmount?: number; evidenceNote?: string },
  ) {
    return this.refunds.request(await this.svc.actorOf(user), id, dto);
  }

  @Patch('refunds/:refundId/review')
  async reviewRefund(
    @CurrentUser() user: RequestUser,
    @Param('refundId') refundId: string,
    @Body() dto: { comment: string },
  ) {
    return this.refunds.review(await this.svc.actorOf(user), refundId, dto);
  }

  @Patch('refunds/:refundId/meeting')
  async refundMeeting(
    @CurrentUser() user: RequestUser,
    @Param('refundId') refundId: string,
    @Body() dto: { alternativesOffered?: string; customerFeedback?: string; exceptionReason?: string },
  ) {
    return this.refunds.recordMeeting(await this.svc.actorOf(user), refundId, dto);
  }

  @Patch('refunds/:refundId/resolve')
  async resolveRefund(
    @CurrentUser() user: RequestUser,
    @Param('refundId') refundId: string,
    @Body() dto: { resolution: string; reason?: string; approvedAmount?: number },
  ) {
    return this.refunds.resolve(await this.svc.actorOf(user), refundId, dto);
  }

  @Patch('refunds/:refundId/complete')
  async completeRefund(
    @CurrentUser() user: RequestUser,
    @Param('refundId') refundId: string,
    @Body() dto: { paidAt: string; method: string; reference: string; proofUrl: string },
  ) {
    return this.refunds.complete(await this.svc.actorOf(user), refundId, dto);
  }

  @Patch(':id/extend')
  async extend(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: { newLastDay: string; reason: string },
  ) {
    return this.svc.extend(await this.svc.actorOf(user), id, dto);
  }

  @Patch(':id/decision')
  async decide(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: { decision: string; note?: string },
  ) {
    return this.svc.decide(await this.svc.actorOf(user), id, dto);
  }
}
