import { Module } from '@nestjs/common';
import { ConversationLogController } from './conversation-log.controller';
import { ConversationLogService } from './conversation-log.service';

@Module({
  controllers: [ConversationLogController],
  providers: [ConversationLogService],
})
export class ConversationLogModule {}
