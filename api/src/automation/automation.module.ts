import { Module } from '@nestjs/common';
import { WorkflowService } from './automation.service';
import { WorkflowScheduler } from './automation.scheduler';
import { AutomationController } from './automation.controller';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [NotificationModule],
  providers: [WorkflowService, WorkflowScheduler],
  controllers: [AutomationController],
  exports: [WorkflowService],
})
export class AutomationModule {}
