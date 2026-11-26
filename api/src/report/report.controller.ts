import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ReportService } from './report.service';
import { isSnapshotFigure } from './period-snapshot.rules';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { Roles } from '../auth/guards';
import { bangkokToday, dayStringOr } from '../common/day-range';

@Controller('reports')
export class ReportController {
  constructor(private service: ReportService) {}

  @Roles('admin', 'closer', 'sales')
  /**
   * The staff photo directory the report tables look up by id (owner, 2026-10-02).
   * Declared before the other routes so it can never be shadowed by a parameter route.
   */
  @Get('staff-photos')
  staffPhotos() {
    return this.service.staffPhotos();
  }

  @Get('weekly-activity')
  weeklyActivity(
    @CurrentUser() user: RequestUser,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    const today = bangkokToday();
    return this.service.weeklyActivity(user, from ?? today, to ?? today);
  }

  @Roles('admin', 'closer', 'sales')
  @Get('activity-detail')
  activityDetail(
    @CurrentUser() user: RequestUser,
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('employeeId') employeeId?: string,
  ) {
    const today = bangkokToday();
    return this.service.activityDetail(user, from ?? today, to ?? today, employeeId);
  }

  @Roles('admin', 'closer', 'sales')
  @Get('monthly-submission')
  monthlySubmission(
    @CurrentUser() user: RequestUser,
    @Query('year') year: string,
    @Query('month') month: string,
  ) {
    const now = new Date();
    return this.service.monthlySubmission(
      user,
      year ? Number(year) : now.getFullYear(),
      month ? Number(month) : now.getMonth() + 1,
    );
  }

  @Roles('admin', 'closer', 'sales')
  @Get('agency-activity')
  agencyActivity(
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('employeeId') employeeId?: string,
  ) {
    const today = bangkokToday();
    const firstOfYear = today.slice(0, 4) + '-01-01';
    return this.service.agencyActivity(from ?? firstOfYear, to ?? today, employeeId);
  }

  @Roles('admin', 'closer', 'sales')
  @Get('daily-tracker')
  dailyTracker(
    @Query('year') year: string,
    @Query('month') month: string,
    @Query('half') half: string,
  ) {
    const now = new Date();
    const y = year ? Number(year) : now.getFullYear();
    const m = month ? Number(month) : now.getMonth() + 1;
    const h = (half === '2' ? 2 : 1) as 1 | 2;
    return this.service.dailyTracker(y, m, h);
  }

  @Roles('admin', 'closer', 'sales')
  @Get('daily-tracker/detail')
  dailyTrackerDetail(
    @Query('employeeId') employeeId: string,
    @Query('date') date: string,
  ) {
    return this.service.dailyTrackerDetail(employeeId, date);
  }

  @Roles('admin', 'closer')
  @Get('agency-performance')
  agencyPerformance(
    @CurrentUser() user: RequestUser,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    const today = bangkokToday();
    const firstOfMonth = today.slice(0, 8) + '01';
    return this.service.agencyPerformance(user, from ?? firstOfMonth, to ?? today);
  }

  /**
   * The strip every report page carries: customers this period, deals closed, units on hold.
   *
   * Open to `sales` as well, unlike the dashboards above — a salesperson sees these same three
   * figures on their own pages, and the endpoint carries no per-person breakdown to leak.
   */
  /**
   * Who brings customers and who sells, per agency — the two columns the agencies list gained.
   *
   * Same roles as the strip: a salesperson works this list every day, and the response carries no
   * per-person figures, only per-agency ones they can already see on each agency's own page.
   */
  /**
   * Sale Status (owner, 2026-10-26) — agencies per salesperson with what each has booked, from all
   * three sources.
   *
   * `sales` is included because a salesperson is meant to see their own book. The SCOPE is decided
   * in the service from the token's own employee id, never from a `saleId` the page sends — a
   * salesperson passing somebody else's id gets their own rows regardless.
   */
  @Roles('admin', 'super_admin', 'manager', 'closer', 'sales')
  @Get('sale-agency-status')
  saleAgencyStatus(
    @CurrentUser() user: RequestUser,
    @Query('saleId') saleId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.saleAgencyStatus(user, { saleId, from, to });
  }

  @Roles('admin', 'closer', 'manager', 'sales')
  @Get('agency-contribution')
  agencyContribution(@Query('from') from?: string, @Query('to') to?: string) {
    const today = bangkokToday();
    const firstOfMonth = today.slice(0, 8) + '01';
    return this.service.agencyContribution(dayStringOr(from, firstOfMonth), dayStringOr(to, today));
  }

  @Roles('admin', 'closer', 'manager', 'sales')
  @Get('period-snapshot')
  periodSnapshot(@Query('from') from?: string, @Query('to') to?: string) {
    const today = bangkokToday();
    const firstOfMonth = today.slice(0, 8) + '01';
    return this.service.periodSnapshot(dayStringOr(from, firstOfMonth), dayStringOr(to, today));
  }

  /** The records behind one figure of the strip (owner, 2026-11-26): customers, closed or holding. */
  @Roles('admin', 'closer', 'manager', 'sales')
  @Get('period-snapshot/rows')
  periodSnapshotRows(
    @CurrentUser() user: RequestUser,
    @Query('figure') figure?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    if (!isSnapshotFigure(figure)) throw new BadRequestException('figure must be customers, closed or holding');
    const today = bangkokToday();
    const firstOfMonth = today.slice(0, 8) + '01';
    return this.service.periodSnapshotRows(dayStringOr(from, firstOfMonth), dayStringOr(to, today), figure, user);
  }

  @Roles('admin', 'closer')
  @Get('seller-performance-dashboard')
  sellerPerformanceDashboard(
    @Query('from') from: string,
    @Query('to') to: string,
    @Query('visitTarget') visitTarget?: string,
    @Query('ohTarget') ohTarget?: string,
    @Query('callTarget') callTarget?: string,
  ) {
    const today = bangkokToday();
    const firstOfMonth = today.slice(0, 8) + '01';
    // `dayStringOr` from common/day-range, not a copy of it. `?? ` alone is not enough — an empty
    // `from=` is a string, so it passes a nullish check and becomes `new Date('')`, an Invalid Date
    // reaching Prisma — and the shared helper's check is a ROUND TRIP, because an impossible day is
    // worse than an invalid one: `new Date('2026-02-30')` is a valid Date of 2 March, so a range
    // asked for "to 30 Feb" would quietly come back two days wider. This file had three copies of
    // that rule written out by hand.
    return this.service.sellerPerformanceDashboard(
      dayStringOr(from, firstOfMonth),
      dayStringOr(to, today),
      visitTarget ? Number(visitTarget) : 2,
      ohTarget ? Number(ohTarget) : 2,
      callTarget ? Number(callTarget) : 7,
    );
  }

  /**
   * The sales list on One Report: who sold which project, which room, for how much (owner,
   * 2026-10-16). Same roles as the dashboard it sits on, and the same date handling — an empty or
   * impossible date falls back to the month rather than becoming an Invalid Date Prisma rejects.
   */
  @Roles('admin', 'closer')
  @Get('sales-list')
  salesList(@Query('from') from?: string, @Query('to') to?: string) {
    const today = bangkokToday();
    const firstOfMonth = today.slice(0, 8) + '01';
    return this.service.salesList(dayStringOr(from, firstOfMonth), dayStringOr(to, today));
  }
}
