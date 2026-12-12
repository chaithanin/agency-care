import { Module } from '@nestjs/common';
import { HelpRequestController } from './help-request.controller';
import { HelpRequestService } from './help-request.service';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [NotificationModule], // NotificationService / MessagingService / LineService
  controllers: [HelpRequestController],
  providers: [HelpRequestService],
  exports: [HelpRequestService], // the activity report raises a help request through it
})
export class HelpRequestModule {}
