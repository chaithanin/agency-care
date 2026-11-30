import { Module } from '@nestjs/common';
import { TaskLinkModule } from '../task-link/task-link.module';
import { AgencyRequestTaskLinkService } from './agency-request-task.service';

/**
 * The Management task an agency request opens (owner, 2026-11-30) - shared by the two kinds on the
 * Agency Requests page, advertising support and marketing materials. Each kind's own service calls
 * this after it moves a request, and registers its own handler with LinkedTaskService.
 */
@Module({
  imports: [TaskLinkModule],
  providers: [AgencyRequestTaskLinkService],
  exports: [AgencyRequestTaskLinkService, TaskLinkModule],
})
export class AgencyRequestTaskModule {}
