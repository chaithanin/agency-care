import { Module } from '@nestjs/common';
import { TaskService } from './task.service';
import { TaskController } from './task.controller';
import { AssignedByMeService } from './assigned-by-me.service';
import { WorkflowModule } from '../workflow/workflow.module';
import { NotificationModule } from '../notification/notification.module';
import { HelpTaskLinkModule } from '../help-request/help-task-link.module';
import { TaskLinkModule } from '../task-link/task-link.module';
import { SellerFollowUpModule } from '../seller-follow-up/seller-follow-up.module';

@Module({
  imports: [WorkflowModule, NotificationModule, HelpTaskLinkModule, TaskLinkModule, SellerFollowUpModule],
  controllers: [TaskController],
  providers: [TaskService, AssignedByMeService],
  exports: [TaskService],
})
export class TaskModule {}
