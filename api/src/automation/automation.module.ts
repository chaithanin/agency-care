import { Module } from '@nestjs/common';
import { WorkflowService } from './automation.service';
import { WorkflowScheduler } from './automation.scheduler';
import { AutomationController } from './automation.controller';
import { CronHealthService } from './cron-health.service';
import { OverdueClearService } from './overdue-clear.service';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [NotificationModule],
  providers: [WorkflowService, WorkflowScheduler, CronHealthService, OverdueClearService],
  controllers: [AutomationController],
  exports: [WorkflowService],
})
export class AutomationModule {}
