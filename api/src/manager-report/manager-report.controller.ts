import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { bangkokToday } from '../common/day-range';
import { ManagerReportService } from './manager-report.service';
import { AgencyTeamService } from './agency-team.service';

/**
 * The Manager Report (owner, 2026-12-05): the day, week or month across sales, agency and
 * marketing on one page, every figure opening its records, with each seller against the month's
 * targets.
 *
 * Managers and admins, and closers (who lead the sales teams and already set KPI targets). Never an
 * external agency login: it names customers, sellers and money. A closer reads their own report, or
 * their team's when they are the leader set on a team (owner, 2026-12-10; the service's `reachFor`).
 *
 * A seller's targets are WRITTEN through the KPI routes (POST /kpi/target/:employeeId, POST
 * /kpi/target-bulk), which own the kpi_targets table; this controller reads them. A team's targets
 * (team_targets) are read and written here, and so is who is on the month's target list
 * (target_list_entries).
 */
@Controller('manager-report')
@UseGuards(InternalOnlyGuard)
@InternalSection('Manager Report')
@Roles('admin', 'super_admin', 'manager', 'closer')
export class ManagerReportController {
  constructor(private readonly service: ManagerReportService, private readonly agencyTeamReport: AgencyTeamService) {}

  @Get()
  report(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.service.report(user, { from, to, employeeId: employeeId?.trim() || undefined });
  }

  /** The calls behind one phone-log figure: `?kind=all|outbound|missed`, a page at a time with `?skip=`. */
  @Get('call-log')
  callLog(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
    @Query('kind') kind?: string,
    @Query('skip') skip?: string,
  ) {
    return this.service.callLog(user, { from, to, employeeId: employeeId?.trim() || undefined, kind, skip });
  }

  /** The online leads of one channel or one seller, a page at a time with `?skip=`. */
  @Get('online-leads')
  onlineLeads(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
    @Query('channel') channel?: string,
    @Query('skip') skip?: string,
  ) {
    return this.service.onlineLeads(user, { from, to, employeeId: employeeId?.trim() || undefined, channel, skip });
  }

  /**
   * The records behind a number of the sellers' table or a target: `?kind=visit_agency,call_agency`
   * (work-ledger.rules.ts), `?employeeId=`, `?search=`, a page at a time with `?skip=`. `?team=agency`:
   * a total of the Agency sales team report; `?agenciesOnly=true`: only the records that name an agency.
   */
  @Get('work')
  work(@CurrentUser() user: RequestUser, @Query() q: Record<string, string | undefined>) {
    return this.service.work(user, {
      from: q.from, to: q.to, employeeId: q.employeeId?.trim() || undefined, teamId: q.teamId?.trim() || undefined, agencyId: q.agencyId?.trim() || undefined,
      kind: q.kind, search: q.search, skip: q.skip, report: q.report, agenciesOnly: q.agenciesOnly, team: q.team?.trim() || undefined,
    });
  }

  /**
   * The Agency sales team report (owner, 2026-12-09, B15): every seller of the agency team - agencies,
   * visits, calls, customers brought with and without an appointment, repeat customers, appointments,
   * rooms sold and the deals that did not close and why - in total, per seller, per agency and by
   * `?group=day|week|month`, over `?from=&to=` (Bangkok days), or `?employeeId=` one person's.
   * Management only: a closer reads the rest of this report for their team, not this.
   */
  @Get('agency-team')
  @Roles('admin', 'super_admin', 'manager')
  agencyTeam(@CurrentUser() user: RequestUser, @Query() q: Record<string, string | undefined>) {
    return this.agencyTeamReport.report(user, { from: q.from, to: q.to, group: q.group, employeeId: q.employeeId?.trim() || undefined });
  }

  @Get('targets')
  targets(@Query('period') period?: string) {
    return this.service.targets(period?.trim() || bangkokToday().slice(0, 7));
  }

  /**
   * One person's targets against their results, six months at a time ending with `?to=yyyy-mm` (this
   * month when none), and how often each target was met (2026-12-15, #5). The people in the reader's
   * reach only, as the rest of this report.
   */
  @Get('target-history')
  targetHistory(@CurrentUser() user: RequestUser, @Query('employeeId') employeeId?: string, @Query('to') to?: string) {
    return this.service.targetHistory(user, { employeeId: employeeId?.trim() || undefined, to });
  }

  /** A team's targets of a month; `:teamKey` is a team id, or "all" for the whole sales team. */
  @Post('team-targets/:teamKey')
  setTeamTarget(@CurrentUser() user: RequestUser, @Param('teamKey') teamKey: string, @Query('period') period: string | undefined, @Body() body: Record<string, unknown>) {
    return this.service.setTeamTarget(user, teamKey, period?.trim() || bangkokToday().slice(0, 7), body);
  }

  /**
   * Put a person on the month's target list or take them off, from `?period=` on: `{ onList: true }`
   * or `{ onList: false }` (manager-report/target-list.rules.ts). Their targets are kept either way.
   */
  @Post('target-list/:employeeId')
  setTargetList(@CurrentUser() user: RequestUser, @Param('employeeId') employeeId: string, @Query('period') period: string | undefined, @Body() body: Record<string, unknown>) {
    return this.service.setTargetList(user, employeeId, period?.trim() || bangkokToday().slice(0, 7), body ?? {});
  }
}
