import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { HomeService } from './home.service';
import { PerformanceWeekService } from './performance-week.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

interface ReqUser { user: { id: string } }

@Controller('home')
@UseGuards(JwtAuthGuard)
export class HomeController {
  constructor(private readonly svc: HomeService, private readonly week: PerformanceWeekService) {}

  /** The activity feed, limited to the caller's sight of customers and agencies (owner, 2026-12-10). */
  @Get('feed')
  feed(@CurrentUser() user: RequestUser, @Query() q: any) {
    return this.svc.feed(user, q);
  }

  /** รายละเอียดของรายการใน Activity Feed — เปิดเป็น popup ตอนคลิก (only what the caller's feed could list) */
  @Get('feed/:id')
  feedDetail(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.svc.feedDetail(id, user);
  }

  /** The comments on one feed item, oldest first — for whoever may open the item. */
  @Get('feed/:id/comments')
  feedComments(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.svc.feedComments(id, user);
  }

  /**
   * Add a comment and notify the item's owner.
   *
   * No `@Roles`: a comment is written AS the caller and notifies the owner of the item they are
   * already allowed to see — the handler receives the caller and the service uses them, which is
   * the thing that actually matters here.
   */
  @Post('feed/:id/comments')
  addFeedComment(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() body: { message?: string },
  ) {
    return this.svc.addFeedComment(user, id, body?.message ?? '');
  }

  @Get('performance-week')
  performance(@CurrentUser() user: RequestUser) {
    return this.week.counts(user);
  }

  /** The records behind one of those figures: conversation | activity | newCustomer | deal | task. */
  @Get('performance-week/:figure')
  performanceRows(@CurrentUser() user: RequestUser, @Param('figure') figure: string) {
    return this.week.rows(user, figure);
  }

  @Get('summary')
  summary(@Req() req: ReqUser) {
    return this.svc.summary(req.user.id);
  }

  @Get('overdue')
  overdue(@Req() req: ReqUser) {
    return this.svc.overdue(req.user.id);
  }

  @Get('leaderboard')
  leaderboard(@Req() req: ReqUser, @Query('metric') metric = 'activity') {
    return this.svc.leaderboard(metric, req.user.id);
  }

  @Get('pending-replies')
  pendingReplies(@Req() req: ReqUser) {
    return this.svc.pendingReplies(req.user.id);
  }

  /**
   * AC-08 - Admin only, checked in the service against `user.role`.
   *
   * Not `@Roles()`: the global RolesGuard lets manager and super_admin through every `@Roles` list
   * by design, so a decorator cannot express "admin only". Same approach as
   * commission-settings.controller.ts.
   */
  @Get('team')
  team(@CurrentUser() user: RequestUser, @Query('teamId') teamId?: string, @Query('role') role?: string) {
    return this.svc.team(user, { teamId, role });
  }

  /** AC-08 - per-team metrics. Admin only, same rule, checked in the service. */
  @Get('teams-overview')
  teamsOverview(@CurrentUser() user: RequestUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.teamsOverview(user, { from, to });
  }
}
