import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { WorkflowService } from './automation.service';
import { CronHealthService } from './cron-health.service';
import { OverdueClearService } from './overdue-clear.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('automation')
export class AutomationController {
  constructor(
    private readonly wf: WorkflowService,
    private readonly cronHealth: CronHealthService,
    private readonly overdueClear: OverdueClearService,
  ) {}

  /** Activity Plan dashboard — today's visits + follow-up (role-scoped) */
  @Get('dashboard')
  dashboard(@CurrentUser() user: RequestUser) {
    return this.wf.dashboard(user);
  }

  /**
   * Clear old overdue work (owner, 2026-12-10) - managers only, by role here and by company-level
   * work visibility in the service. The rule is in overdue-clear.rules.ts.
   *
   * GET  preview?cutoff=yyyy-mm-dd   what a clear would do; writes nothing
   * POST { cutoff }                  do it
   * POST undo { batchId }            put the most recent clear back
   */
  @Get('overdue-clear/preview')
  @Roles('manager', 'super_admin', 'admin')
  overdueClearPreview(@CurrentUser() user: RequestUser, @Query('cutoff') cutoff?: string) {
    return this.overdueClear.preview(user, cutoff);
  }

  @Post('overdue-clear')
  @Roles('manager', 'super_admin', 'admin')
  overdueClearApply(@CurrentUser() user: RequestUser, @Body() body: { cutoff?: string }) {
    return this.overdueClear.apply(user, body);
  }

  @Post('overdue-clear/undo')
  @Roles('manager', 'super_admin', 'admin')
  overdueClearUndo(@CurrentUser() user: RequestUser, @Body() body: { batchId?: string }) {
    return this.overdueClear.undo(user, body);
  }

  /** timeline ของ lead/deal (WF10) — append-only; a lead or deal in the caller's sight (2026-12-10) */
  @Get('timeline')
  timeline(@CurrentUser() user: RequestUser, @Query('entity') entity: string, @Query('id') id: string) {
    return this.wf.listTimeline(entity || 'lead', id, user);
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
