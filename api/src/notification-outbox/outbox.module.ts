import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';
import { OutboxController } from './outbox.controller';
import { OutboxService } from './outbox.service';

// Exported so every other module can call OutboxService.notify() for its events.
@Module({
  imports: [PrismaModule, NotificationModule],
  controllers: [OutboxController],
  providers: [OutboxService],
  exports: [OutboxService],
})
export class NotificationOutboxModule {}
