import { Module } from '@nestjs/common';
import { WorkflowService } from './automation.service';
import { AutomationController } from './automation.controller';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [NotificationModule],
  providers: [WorkflowService],
  controllers: [AutomationController],
  exports: [WorkflowService],
})
export class AutomationModule {}
