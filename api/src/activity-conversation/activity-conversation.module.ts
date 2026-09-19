import { Module } from '@nestjs/common';
import { ActivityConversationController } from './activity-conversation.controller';
import { ActivityConversationService } from './activity-conversation.service';

@Module({
  controllers: [ActivityConversationController],
  providers: [ActivityConversationService],
})
export class ActivityConversationModule {}
