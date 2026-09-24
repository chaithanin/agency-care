import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CommissionService } from './commission.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { CommissionAction } from './commission.rules';

/**
 * Phase 3 · Commission. Its own prefix rather than hanging off /deals, so neither controller's
 * routes can shadow the other's. Viewing is open to anyone who can see the deal; every change is
 * checked against `user.role` in the service, never by hiding a button.
 */
@Controller('deal-commissions')
export class CommissionController {
  constructor(private service: CommissionService) {}

  /** Every entry across deals — deleted deals and legacy imports are already excluded. */
  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('recipientType') recipientType?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('project') project?: string,
    @Query('agencyId') agencyId?: string,
    @Query('agencyType') agencyType?: string,
    @Query('lineKind') lineKind?: string,
  ) {
    return this.service.list(user, { q, status, recipientType, from, to, project, agencyId, agencyType, lineKind });
  }

  @Get('deal/:dealId')
  deal(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string) {
    return this.service.deal(dealId, user);
  }

  /** The recipients this deal has that do not have an entry yet, with any rate already recorded. */
  @Get('deal/:dealId/suggestions')
  suggestions(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string) {
    return this.service.suggestions(dealId, user);
  }

  /** The promotion lines to ask about, the saved snapshot, and what the basis would become. */
  @Get('deal/:dealId/promotion-value')
  promotionContext(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string) {
    return this.service.promotionContext(dealId, user);
  }

  /** Save the breakdown — the only way `promotion_value` ever moves. */
  @Post('deal/:dealId/promotion-value')
  savePromotionValue(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string, @Body() body: any) {
    return this.service.savePromotionValue(user, dealId, body);
  }

  /** Answer "does this promotion reduce the basis?" once, on the promotion master. */
  @Patch('promotions/:kind/:id/reduces-basis')
  setFlag(
    @CurrentUser() user: RequestUser,
    @Param('kind') kind: 'agency' | 'promotion',
    @Param('id') id: string,
    @Body() body: { reducesBasis?: boolean | null; reason?: string },
  ) {
    const value = body?.reducesBasis === true ? true : body?.reducesBasis === false ? false : null;
    return this.service.setPromotionFlag(user, kind === 'agency' ? 'agency' : 'promotion', id, value, body?.reason);
  }

  @Post('deal/:dealId/entries')
  add(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string, @Body() body: any) {
    return this.service.addEntries(user, dealId, body);
  }

  @Patch('entries/:entryId')
  update(@CurrentUser() user: RequestUser, @Param('entryId') entryId: string, @Body() body: any) {
    return this.service.updateEntry(user, entryId, body);
  }

  /** A correction to a committed entry — a new entry carrying the difference, never an edit. */
  @Post('entries/:entryId/adjust')
  adjust(@CurrentUser() user: RequestUser, @Param('entryId') entryId: string, @Body() body: any) {
    return this.service.adjust(user, entryId, body);
  }

  /** submit · approve · reject · hold · release · ready · pay · cancel · reverse */
  @Post('entries/:entryId/:action')
  act(
    @CurrentUser() user: RequestUser,
    @Param('entryId') entryId: string,
    @Param('action') action: CommissionAction,
    @Body() body: any,
  ) {
    return this.service.act(user, entryId, action, body ?? {});
  }

  @Get('entries/:entryId/history')
  history(@Param('entryId') entryId: string) {
    return this.service.history(entryId);
  }

  /** Re-run the arithmetic on the entries that may still move (the committed ones never budge). */
  @Post('deal/:dealId/recalculate')
  async recalculate(@CurrentUser() user: RequestUser, @Param('dealId') dealId: string, @Body() body: any) {
    const changed = await this.service.recalculate(dealId, user, String(body?.reason ?? 'Recalculated by hand'));
    return { changed, ...(await this.service.deal(dealId)) };
  }
}
