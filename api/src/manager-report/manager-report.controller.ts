import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { bangkokToday } from '../common/day-range';
import { ManagerReportService } from './manager-report.service';

/**
 * The Manager Report (owner, 2026-12-05): the day, week or month across sales, agency and
 * marketing on one page, every figure opening its records, with each seller against the month's
 * targets.
 *
 * Managers and admins, and closers (who lead the sales teams and already set KPI targets). Never an
 * external agency login: it names customers, sellers and money.
 *
 * Targets are WRITTEN through the KPI routes (POST /kpi/target/:employeeId, POST /kpi/target-bulk),
 * which own the kpi_targets table; this controller only reads them.
 */
@Controller('manager-report')
@UseGuards(InternalOnlyGuard)
@InternalSection('Manager Report')
@Roles('admin', 'super_admin', 'manager', 'closer')
export class ManagerReportController {
  constructor(private readonly service: ManagerReportService) {}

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
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
    @Query('kind') kind?: string,
    @Query('skip') skip?: string,
  ) {
    return this.service.callLog({ from, to, employeeId: employeeId?.trim() || undefined, kind, skip });
  }

  /** The online leads of one channel or one seller, a page at a time with `?skip=`. */
  @Get('online-leads')
  onlineLeads(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('employeeId') employeeId?: string,
    @Query('channel') channel?: string,
    @Query('skip') skip?: string,
  ) {
    return this.service.onlineLeads({ from, to, employeeId: employeeId?.trim() || undefined, channel, skip });
  }

  /** One seller's visits or calls of a month, as counted against the target: `?kind=visits|calls&period=yyyy-mm`. */
  @Get('month-plans')
  monthPlans(@Query('period') period?: string, @Query('employeeId') employeeId?: string, @Query('kind') kind?: string) {
    return this.service.monthPlans({ period, employeeId: employeeId?.trim() || undefined, kind });
  }

  @Get('targets')
  targets(@Query('period') period?: string) {
    return this.service.targets(period?.trim() || bangkokToday().slice(0, 7));
  }
}
