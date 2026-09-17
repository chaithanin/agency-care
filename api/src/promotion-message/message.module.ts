import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';
import { MessageController } from './message.controller';
import { MessageService } from './message.service';

@Module({
  imports: [PrismaModule, NotificationModule], // real LINE / Email send for external messages
  controllers: [MessageController],
  providers: [MessageService],
  exports: [MessageService],
})
export class PromotionMessageModule {}
