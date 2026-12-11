import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/guards';
import type { RequestUser } from '../common/current-user.decorator';
import { OnlineSaleService } from './online-sale.service';
import { OnlineQueueService } from './online-queue.service';
import { OnlineSourcesService } from './online-sources.service';
import { OnlineLeadRulesService } from './lead-rules.service';
import { OnlineTeamService } from './online-team.service';
import { OnlineSummaryService, type SummaryQuery } from './online-summary.service';
import type { QueueQuery } from './online-queue.rules';

/**
 * Online Sale (owner, 2026-11-27). `sales` is admitted at the guard only because an Online Sale
 * holds that role; the service then requires the Online Sale POSITION or a manager role on every
 * route, so a field seller is refused there.
 */
@Roles('manager', 'admin', 'super_admin', 'sales')
@Controller('online-sale')
export class OnlineSaleController {
  constructor(
    private readonly svc: OnlineSaleService, private readonly list: OnlineQueueService, private readonly sourceState: OnlineSourcesService,
    private readonly leadRules: OnlineLeadRulesService, private readonly teamOf: OnlineTeamService,
    private readonly report: OnlineSummaryService,
  ) {}

  /** Whether the signed-in person may use Online Sale — the menu asks this. */
  @Get('access')
  access(@CurrentUser() user: RequestUser) {
    return this.svc.access(user);
  }

  @Get('queue')
  queue(@CurrentUser() user: RequestUser, @Query() q: QueueQuery) {
    return this.list.queue(user, q);
  }

  /** One customer's contacts, chat days, appointments and changes of seller, newest first. */
  @Get('leads/:id/history')
  history(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.list.history(user, id);
  }

  /** Whoever holds an online record now, for the list's seller filter. `sellers` is who one can be GIVEN to. */
  @Get('holders')
  holders(@CurrentUser() user: RequestUser) {
    return this.list.holders(user);
  }

  /** When each source was last read and last delivered, and what is wrong. */
  @Get('sources')
  sources(@CurrentUser() user: RequestUser) {
    return this.sourceState.sources(user);
  }

  @Get('sellers')
  sellers(@CurrentUser() user: RequestUser) {
    return this.svc.sellers(user);
  }

  @Post('assign')
  assign(@CurrentUser() user: RequestUser, @Body() body: { leadIds?: unknown; employeeId?: unknown }) {
    return this.svc.assign(user, body);
  }

  @Get('summary')
  summary(@CurrentUser() user: RequestUser, @Query() q: { from?: string; to?: string }) {
    return this.svc.summary(user, q);
  }

  /** Each person of the online team over the days chosen (team-performance.rules.ts). */
  @Get('team')
  team(@CurrentUser() user: RequestUser, @Query() q: { from?: string; to?: string }) {
    return this.teamOf.team(user, q);
  }

  // ─── the online-lead rules (2026-12-10): read by anybody here, changed and applied by managers ───

  @Get('rules')
  rules(@CurrentUser() user: RequestUser) {
    return this.leadRules.rulesFor(user);
  }

  @Put('rules')
  saveRules(@CurrentUser() user: RequestUser, @Body() body: { mode?: unknown; team?: unknown; targets?: unknown; version?: unknown }) {
    return this.leadRules.save(user, body);
  }

  /** Whom each lead without a seller would go to. Nothing is written. */
  @Get('rules/proposal')
  proposal(@CurrentUser() user: RequestUser, @Query() q: { kind?: string }) {
    return this.leadRules.proposal(user, q);
  }

  @Post('rules/apply')
  applyRules(@CurrentUser() user: RequestUser, @Body() body: { version?: unknown; rows?: unknown }) {
    return this.leadRules.apply(user, body);
  }

  /** The Online Pipeline's Summary report: `from`, `to` (Bangkok days), `group` day|week|month, `seller` (management). */
  @Get('summary-report')
  summaryReport(@CurrentUser() user: RequestUser, @Query() q: SummaryQuery) {
    return this.report.report(user, q);
  }
}
