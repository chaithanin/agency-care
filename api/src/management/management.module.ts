import { Module } from '@nestjs/common';
import { ManagementService } from './management.service';
import { ManagementController } from './management.controller';
import { StaffTasksController } from './staff-tasks.controller';
import { StaffTasksService } from './staff-tasks.service';
import { NotificationModule } from '../notification/notification.module';
import { HelpTaskLinkModule } from '../help-request/help-task-link.module';
import { TaskLinkModule } from '../task-link/task-link.module';

@Module({
  imports: [NotificationModule, HelpTaskLinkModule, TaskLinkModule],
  controllers: [ManagementController, StaffTasksController],
  providers: [ManagementService, StaffTasksService],
  // the Manager Report shows the same team workload as the Management board
  exports: [ManagementService],
})
export class ManagementModule {}
