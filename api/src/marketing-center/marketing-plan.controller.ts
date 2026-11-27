import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/guards';
import type { RequestUser } from '../common/current-user.decorator';
import { MarketingPlanService } from './marketing-plan.service';
import { MetaPublishService } from './meta-publish.service';

const PLANNERS = ['admin', 'super_admin', 'manager', 'marketing'] as const;
type Kind = 'budget' | 'ad_draft';
const kindOf = (k: string): Kind => {
  if (k === 'budgets') return 'budget';
  if (k === 'drafts') return 'ad_draft';
  throw new BadRequestException('Budgets or drafts');
};

/**
 * Marketing Center phase 3 (2026-11-27): budgets, ad drafts, and their two-step approval. The
 * Marketing Center's people see it (owner, 26 Nov); who may DECIDE is the chain's rule, checked in
 * the service (marketing-plan.rules.ts), not by these role lists.
 */
@Controller('marketing-center')
export class MarketingPlanController {
  constructor(private readonly svc: MarketingPlanService, private readonly pub: MetaPublishService) {}

  @Roles(...PLANNERS)
  @Get('budgets')
  budgets(@CurrentUser() me: RequestUser, @Query('period') period?: string) { return this.svc.budgets(me, period); }

  @Roles(...PLANNERS)
  @Post('budgets')
  createBudget(@CurrentUser() me: RequestUser, @Body() body: Record<string, unknown>) { return this.svc.createBudget(me, body); }

  @Roles(...PLANNERS)
  @Patch('budgets/:id')
  updateBudget(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.svc.updateBudget(me, id, body); }

  @Roles(...PLANNERS)
  @Get('drafts')
  drafts(@CurrentUser() me: RequestUser, @Query('state') state?: string) { return this.svc.drafts(me, state); }

  @Roles(...PLANNERS)
  @Get('drafts/options')
  options() { return this.svc.options(); }

  @Roles(...PLANNERS)
  @Get('drafts/forms/:pageId')
  forms(@Param('pageId') pageId: string) { return this.svc.forms(pageId); }

  @Roles(...PLANNERS)
  @Get('drafts/:id')
  draft(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.svc.draft(me, id); }

  @Roles(...PLANNERS)
  @Post('drafts')
  createDraft(@CurrentUser() me: RequestUser, @Body() body: Record<string, unknown>) { return this.svc.createDraft(me, body); }

  @Roles(...PLANNERS)
  @Patch('drafts/:id')
  updateDraft(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.svc.updateDraft(me, id, body); }

  @Roles(...PLANNERS)
  @Get('approvals/waiting')
  waiting(@CurrentUser() me: RequestUser) { return this.svc.waiting(me); }

  // ── phase 4 (2026-11-27): publishing. Who may is the service's rule (a manager), checked there. ──
  @Roles(...PLANNERS)
  @Get('drafts/:id/writes')
  writes(@Param('id') id: string) { return this.pub.writes(id); }

  @Roles('manager', 'super_admin')
  @Post('drafts/:id/publish')
  publish(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.pub.publish(me, id); }

  @Roles('manager', 'super_admin')
  @Post('drafts/:id/activate')
  activate(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.pub.activate(me, id); }

  @Roles('manager', 'super_admin')
  @Post('drafts/:id/pause')
  pause(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.pub.pause(me, id); }

  @Roles('manager', 'super_admin')
  @Post('drafts/:id/budget')
  budget(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) { return this.pub.changeBudget(me, id, body); }

  @Roles(...PLANNERS)
  @Post(':kind/:id/submit')
  submit(@CurrentUser() me: RequestUser, @Param('kind') kind: string, @Param('id') id: string) { return this.svc.submit(me, kindOf(kind), id); }

  @Roles(...PLANNERS)
  @Post(':kind/:id/decide')
  decide(@CurrentUser() me: RequestUser, @Param('kind') kind: string, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.svc.decide(me, kindOf(kind), id, body);
  }

  @Roles(...PLANNERS)
  @Post(':kind/:id/archive')
  archive(@CurrentUser() me: RequestUser, @Param('kind') kind: string, @Param('id') id: string) { return this.svc.archive(me, kindOf(kind), id); }
}
