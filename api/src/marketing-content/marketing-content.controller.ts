import { Body, Controller, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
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
  meta(@CurrentUser() me: RequestUser) { return this.svc.meta(me); }

  @Get('items')
  list(@CurrentUser() me: RequestUser, @Query() q: Record<string, unknown>) { return this.svc.list(me, qs(q)); }

  @Get('items/:id')
  one(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.svc.one(me, id); }

  @Post('items')
  create(@CurrentUser() me: RequestUser, @Body() b: unknown) { return this.svc.create(me, body(b)); }

  @Patch('items/:id')
  update(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() b: unknown) { return this.svc.update(me, id, body(b)); }

  /** A card dragged on the Board, or moved with its "Move to" menu: { to: status, note?, url?, reason? }; a late step needs `reason`. */
  @Patch('items/:id/stage')
  move(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() b: unknown) {
    const v = body(b);
    return this.svc.move(me, id, { to: v.to, note: v.note, url: v.url, reason: v.reason });
  }

  /** copy_ready · design_ready · submit · approve · ask_changes (note) · publish (url) · cancel · reopen; a late step needs `reason` */
  @Post('items/:id/:action')
  act(@CurrentUser() me: RequestUser, @Param('id') id: string, @Param('action') action: string, @Body() b: unknown) {
    const v = body(b);
    return this.svc.act(me, id, action, { note: v.note, url: v.url, reason: v.reason });
  }

  /**
   * One person's duties; `window` = today · week · plan (the month) for the time view; `from` and `to`
   * (YYYY-MM-DD, at most 120 days) add `strip`, their duties due on those days, for the sliding day strip;
   * `who` = all · team · marketing: a group's duties instead (managers and the Marketing manager).
   */
  @Get('duties')
  duties(@CurrentUser() me: RequestUser, @Query() q: Record<string, unknown>) {
    const v = qs(q);
    return this.svc.duties(me, v.userId, v.window, v.from !== undefined || v.to !== undefined ? { from: v.from, to: v.to } : undefined, v.who);
  }

  /** The Marketing reports: by section and by person, for from-to, with q · section · personId. */
  @Get('reports')
  reports(@CurrentUser() me: RequestUser, @Query() q: Record<string, unknown>) { return this.svc.reports(me, qs(q)); }

  /** Who held each marketing role, newest first (`role` for one). */
  @Get('roles')
  roles(@Query('role') role?: string) { return this.svc.roleHistory(typeof role === 'string' ? role : undefined); }

  /** Puts a person in a role (`userId`), or leaves it open (no userId): its open work moves with it. */
  @Put('roles/:role')
  setRole(@CurrentUser() me: RequestUser, @Param('role') role: string, @Body() b: unknown) { return this.svc.setRole(me, role, body(b)); }

  @Get('team')
  team(@CurrentUser() me: RequestUser, @Query() q: Record<string, unknown>) { return this.svc.team(me, qs(q)); }

  // positions and team members (owner, 2027-01-01): who may do each is decided in the service
  /** '+ Add position': { name, sections, does }. */
  @Post('positions')
  addPosition(@CurrentUser() me: RequestUser, @Body() b: unknown) { return this.svc.addPosition(me, body(b)); }

  /** Changes a position's name, types of work, writes or designs. */
  @Patch('positions/:id')
  editPosition(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() b: unknown) { return this.svc.editPosition(me, id, body(b)); }

  /** Retires a position with no open work. */
  @Post('positions/:id/retire')
  retirePosition(@CurrentUser() me: RequestUser, @Param('id') id: string) { return this.svc.retirePosition(me, id); }

  /** Staff who could join the Marketing team (`q`: part of a name). */
  @Get('team/candidates')
  memberCandidates(@CurrentUser() me: RequestUser, @Query() q: Record<string, unknown>) { return this.svc.memberCandidates(me, qs(q)); }

  /** 'Add team member': { userId }; their department becomes Marketing. */
  @Post('team/members')
  addMember(@CurrentUser() me: RequestUser, @Body() b: unknown) { return this.svc.addMember(me, body(b)); }

  @Get('plans')
  plans() { return this.svc.plans(); }

  /** The GTG monthly plan as it would be loaded now (owner, 2027-01-01): `startsOn`, `approverId`. */
  @Get('plans/template')
  template(@CurrentUser() me: RequestUser, @Query() q: Record<string, unknown>) { return this.svc.monthlyTemplate(me, qs(q)); }

  /** Loads it: { startsOn, approverId?, keys? }. A manager or the Marketing manager; a plan already there is skipped. */
  @Post('plans/template')
  loadTemplate(@CurrentUser() me: RequestUser, @Body() b: unknown) { return this.svc.loadMonthly(me, body(b)); }

  /** The days the repeat plans go out between `from` and `to` whose cards are not made yet, for the calendar. */
  @Get('plans/days')
  planDays(@Query() q: Record<string, unknown>) { return this.svc.plannedDays(qs(q)); }

  @Post('plans')
  createPlan(@CurrentUser() me: RequestUser, @Body() b: unknown) { return this.svc.savePlan(me, null, body(b)); }

  @Patch('plans/:id')
  updatePlan(@CurrentUser() me: RequestUser, @Param('id') id: string, @Body() b: unknown) { return this.svc.savePlan(me, id, body(b)); }
}
