import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/guards';
import type { RequestUser } from '../common/current-user.decorator';
import { CONTENT_ROLES } from './marketing-content.rules';
import { MarketingContentService } from './marketing-content.service';

/** Query values as plain strings only: `?status[not]=x` must never reach Prisma as an operator. */
const qs = (q: Record<string, unknown>) => Object.fromEntries(Object.entries(q ?? {}).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
const body = (b: unknown) => (b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {});

/**
 * Marketing Content Planner (owner, 2026-12-30). Marketing staff (by role or the MARKETING department,
 * which RolesGuard grants as `marketing`) and managers reach it. Outside /marketing-center on purpose:
 * the rest of Marketing is still the system administrator's alone (common/marketing-preview.ts), and the
 * owner opened this part to the team. What each person may DO to an item is decided in the service.
 */
@Roles(...CONTENT_ROLES)
@Controller('marketing-content')
export class MarketingContentController {
  constructor(private readonly svc: MarketingContentService) {}

  @Get('meta')
  meta() { return this.svc.meta(); }

  @Get('items')
  list(@CurrentUser() me: RequestUser, @Query() q: Record<string, unknown>) { return this.svc.list(me, qs(q)); }

  @Get('items/:id')
  one(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.svc.one(me, id); }

  @Post('items')
  create(@CurrentUser() me: RequestUser, @Body() b: unknown) { return this.svc.create(me, body(b)); }

  @Patch('items/:id')
  update(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() b: unknown) { return this.svc.update(me, id, body(b)); }

  /** A card dragged on the Board, or moved with its "Move to" menu: { to: status, note?, url? }. */
  @Patch('items/:id/stage')
  move(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() b: unknown) {
    const v = body(b);
    return this.svc.move(me, id, { to: v.to, note: v.note, url: v.url });
  }

  /** copy_ready · design_ready · submit · approve · ask_changes (note) · publish (url) · cancel · reopen */
  @Post('items/:id/:action')
  act(@CurrentUser() me: RequestUser, @Param('id') id: string, @Param('action') action: string, @Body() b: unknown) {
    const v = body(b);
    return this.svc.act(me, id, action, { note: v.note, url: v.url });
  }

  @Get('duties')
  duties(@CurrentUser() me: RequestUser, @Query('userId') userId?: string) { return this.svc.duties(me, typeof userId === 'string' ? userId : undefined); }

  @Get('team')
  team(@CurrentUser() me: RequestUser, @Query() q: Record<string, unknown>) { return this.svc.team(me, qs(q)); }

  @Get('plans')
  plans() { return this.svc.plans(); }

  @Post('plans')
  createPlan(@CurrentUser() me: RequestUser, @Body() b: unknown) { return this.svc.savePlan(me, null, body(b)); }

  @Patch('plans/:id')
  updatePlan(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() b: unknown) { return this.svc.savePlan(me, id, body(b)); }
}
