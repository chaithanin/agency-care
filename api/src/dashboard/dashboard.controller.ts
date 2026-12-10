import { Controller, Get, Param, Query } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Roles('admin', 'closer')
@Controller('dashboard')
export class DashboardController {
  constructor(private service: DashboardService) {}

  @Get('summary')
  summary(@Query('date') date?: string) {
    return this.service.summary(date);
  }

  @Get('weekly')
  weekly() {
    return this.service.weekly();
  }

  @Get('overview')
  overview(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('team') team?: string,
    @Query('seller') seller?: string,
  ) {
    return this.service.overview(from, to, team, seller);
  }

  @Get('filters')
  filters() {
    return this.service.filters();
  }

  // Plan vs Actual drill lists (this week): bucket = planned | visited | unable | made
  @Get('plan-list')
  planList(
    @Query('bucket') bucket: string,
    @Query('team') team?: string,
    @Query('seller') seller?: string,
  ) {
    return this.service.planList(bucket, team, seller);
  }

  // The two agency figures of Plan vs Actual: kind = assigned | active
  @Get('agencies')
  agencies(
    @Query('kind') kind: string,
    @Query('team') team?: string,
    @Query('seller') seller?: string,
  ) {
    return this.service.agencyList(kind, team, seller);
  }

  // Total Salespeople Activity Today: kind = visit | call | text | office, or nothing for all of them
  @Get('activity-today')
  activityToday(
    @CurrentUser() user: RequestUser,
    @Query('kind') kind?: string,
    @Query('team') team?: string,
    @Query('seller') seller?: string,
  ) {
    return this.service.activityToday(user, kind, team, seller);
  }

  // The day's activity table on CRM 360: date = yyyy-mm-dd, today when none (activity-today.rules.ts)
  @Get('activity-day')
  activityDay(
    @CurrentUser() user: RequestUser,
    @Query('date') date?: string,
    @Query('team') team?: string,
    @Query('seller') seller?: string,
  ) {
    return this.service.activityDay(user, date?.trim() || undefined, team, seller);
  }

  /**
   * Seller Performance drill-downs (2026-12-03): the plans behind one "done / planned" cell, and the
   * agencies behind a row's AGENCY figure. Same range and counting as `overview` - see the service.
   */
  @Get('seller-plans')
  sellerPlans(
    @Query('employeeId') employeeId: string,
    @Query('bucket') bucket: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.sellerPlans(employeeId, bucket, from, to);
  }

  @Get('seller-agencies')
  sellerAgencies(@Query('employeeId') employeeId: string) {
    return this.service.sellerAgencies(employeeId);
  }

  // Report summary behind one plan
  @Get('plan/:id/report')
  planReport(@Param('id') id: string) {
    return this.service.planReport(id);
  }

  // New Lead Registered drill — list of leads behind the box (range + scope)
  @Get('new-leads')
  newLeads(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('team') team?: string,
    @Query('seller') seller?: string,
  ) {
    return this.service.newLeadsList(from, to, team, seller, user);
  }

  // Holding drill — list of holding deals behind the box (live + scope)
  @Get('holding')
  holding(
    @Query('team') team?: string,
    @Query('seller') seller?: string,
  ) {
    return this.service.holdingList(team, seller);
  }

  @Get('today-plans')
  todayPlans(
    @Query('date') date?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.todayPlans(date, from, to);
  }
}
