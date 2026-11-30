import { Module } from '@nestjs/common';
import { HelpRequestController } from './help-request.controller';
import { HelpRequestService } from './help-request.service';
import { NotificationModule } from '../notification/notification.module';
import { HelpTaskLinkModule } from './help-task-link.module';

@Module({
  imports: [NotificationModule, HelpTaskLinkModule], // NotificationService / MessagingService / LineService
  controllers: [HelpRequestController],
  providers: [HelpRequestService],
})
export class HelpRequestModule {}
