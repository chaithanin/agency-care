import { Module } from '@nestjs/common';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { NotificationModule } from '../notification/notification.module';
import { TaskModule } from '../task/task.module';

@Module({
  imports: [NotificationModule, TaskModule],
  controllers: [ChatController],
  providers: [ChatService],
  exports: [ChatService],
})
export class ChatModule {}
