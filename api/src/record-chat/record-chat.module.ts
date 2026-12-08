import { Module } from '@nestjs/common';
import { ManagementModule } from '../management/management.module';
import { NotificationModule } from '../notification/notification.module';
import { SellerFollowUpModule } from '../seller-follow-up/seller-follow-up.module';
import { TaskModule } from '../task/task.module';
import { RecordChatController } from './record-chat.controller';
import { RecordChatService } from './record-chat.service';

@Module({
  imports: [ManagementModule, TaskModule, NotificationModule, SellerFollowUpModule],
  controllers: [RecordChatController],
  providers: [RecordChatService],
})
export class RecordChatModule {}
