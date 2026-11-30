import { Module } from '@nestjs/common';
import { ManagementService } from './management.service';
import { ManagementController } from './management.controller';
import { NotificationModule } from '../notification/notification.module';
import { HelpTaskLinkModule } from '../help-request/help-task-link.module';

@Module({
  imports: [NotificationModule, HelpTaskLinkModule],
  controllers: [ManagementController],
  providers: [ManagementService],
})
export class ManagementModule {}
