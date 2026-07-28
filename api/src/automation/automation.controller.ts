import { Controller, Get, Query } from '@nestjs/common';
import { WorkflowService } from './automation.service';
import { Roles } from '../auth/guards';

@Controller('automation')
export class AutomationController {
  constructor(private readonly wf: WorkflowService) {}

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
}
