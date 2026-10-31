import { Controller, Get, Query } from '@nestjs/common';
import { WorkflowService } from './automation.service';
import { CronHealthService } from './cron-health.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('automation')
export class AutomationController {
  constructor(
    private readonly wf: WorkflowService,
    private readonly cronHealth: CronHealthService,
  ) {}

  /** Activity Plan dashboard — today's visits + follow-up (role-scoped) */
  @Get('dashboard')
  dashboard(@CurrentUser() user: RequestUser) {
    return this.wf.dashboard(user);
  }

  /** timeline ของ lead/deal (WF10) — append-only */
  @Get('timeline')
  timeline(@Query('entity') entity: string, @Query('id') id: string) {
    return this.wf.listTimeline(entity || 'lead', id);
  }

  /** workflow events log (WF13 audit foundation) — manager+ */
  @Get('events')
  @Roles('manager', 'super_admin', 'admin')
  events(@Query('limit') limit?: string) {
    return this.wf.listEvents(Number(limit) || 100);
  }

  /**
   * Every scheduled job, with when it last actually ran — manager+ (owner, 31 Oct 2026).
   *
   * Operational, not business data: job names and timestamps. It is here rather than on the
   * Notification Center's own controller because half of these jobs send nothing at all.
   */
  @Get('cron-health')
  @Roles('manager', 'super_admin', 'admin')
  cronHealthList() {
    return this.cronHealth.list();
  }
}
