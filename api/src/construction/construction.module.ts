import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ConstructionController } from './construction.controller';
import { ConstructionService } from './construction.service';
import { ConstructionReminders } from './construction.reminders';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';

@Module({
  imports: [PrismaModule, NotificationOutboxModule], // module 8: submitted / approved / reminders
  controllers: [ConstructionController],
  providers: [ConstructionService, ConstructionReminders],
  exports: [ConstructionService],
})
export class ConstructionModule {}
