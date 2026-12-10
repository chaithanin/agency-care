import { Module } from '@nestjs/common';
import { AgencyOnboardingModule } from '../agency-onboarding/agency-onboarding.module';
import { ManagementModule } from '../management/management.module';
import { NotificationModule } from '../notification/notification.module';
import { SellerFollowUpModule } from '../seller-follow-up/seller-follow-up.module';
import { TaskModule } from '../task/task.module';
import { RecordChatController } from './record-chat.controller';
import { RecordChatService } from './record-chat.service';

@Module({
  // AgencyOnboardingModule: who may open an onboarding's chat is who may open the onboarding
  imports: [ManagementModule, TaskModule, NotificationModule, SellerFollowUpModule, AgencyOnboardingModule],
  controllers: [RecordChatController],
  providers: [RecordChatService],
})
export class RecordChatModule {}
