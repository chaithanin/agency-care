import { Module } from '@nestjs/common';
import { ManagementService } from './management.service';
import { ManagementController } from './management.controller';
import { MgmtSearchService } from './mgmt-search.service';
import { StaffTasksController } from './staff-tasks.controller';
import { StaffTasksService } from './staff-tasks.service';
import { DailyReportController, MgmtSearchController, SalesTasksController, TaskBoardController } from './task-board.controller';
import { DailyReportService } from './daily-report.service';
import { TaskBoardService } from './task-board.service';
import { TaskExtrasService } from './task-extras.service';
import { NotificationModule } from '../notification/notification.module';
import { HelpTaskLinkModule } from '../help-request/help-task-link.module';
import { TaskLinkModule } from '../task-link/task-link.module';
import { SellerFollowUpModule } from '../seller-follow-up/seller-follow-up.module';

@Module({
  imports: [NotificationModule, HelpTaskLinkModule, TaskLinkModule, SellerFollowUpModule],
  controllers: [ManagementController, StaffTasksController, TaskBoardController, SalesTasksController, DailyReportController, MgmtSearchController],
  providers: [ManagementService, StaffTasksService, TaskExtrasService, TaskBoardService, MgmtSearchService, DailyReportService],
  // the Manager Report shows the same team workload as the Management board
  exports: [ManagementService],
})
export class ManagementModule {}
