import { Controller, Get, Param, Query } from '@nestjs/common';
import { ActivityMetric, DashboardService } from './dashboard.service';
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

  // One normalised activity list behind every activity-style number (see DashboardService.activities)
  @Get('activities')
  activities(
    @Query('metric') metric: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('team') team?: string,
    @Query('seller') seller?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.service.activities({ metric: metric as ActivityMetric, from, to, team, seller, employeeId });
  }

  // Last-synced per data source + data-quality counters (read-only)
  @Get('sync-status')
  syncStatus() {
    return this.service.syncStatus();
  }

  @Get('filters')
  filters() {
    return this.service.filters();
  }

  // Plan vs Actual drill lists (this week): bucket = planned | visited | unable
  @Get('plan-list')
  planList(
    @Query('bucket') bucket: string,
    @Query('team') team?: string,
    @Query('seller') seller?: string,
  ) {
    return this.service.planList(bucket, team, seller);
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
    @CurrentUser() user: RequestUser,
    @Query('team') team?: string,
    @Query('seller') seller?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.service.holdingList(team, seller, user, from, to);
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
