import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';
import { MessageController } from './message.controller';
import { MessageService } from './message.service';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';

@Module({
  imports: [PrismaModule, NotificationModule, NotificationOutboxModule], // real LINE / Email send for external messages; module 8 event
  controllers: [MessageController],
  providers: [MessageService],
  exports: [MessageService],
})
export class PromotionMessageModule {}
