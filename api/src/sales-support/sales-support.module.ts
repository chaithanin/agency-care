import { Module } from '@nestjs/common';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';
import { TaskModule } from '../task/task.module';
import { SalesSupportController } from './sales-support.controller';
import { SalesSupportService } from './sales-support.service';

/**
 * Sales support asked for in Booking: the tasks of a request, the reminders, and the banner's two routes.
 * Imported by BookingIntegrationModule, whose webhook hands the event over.
 */
@Module({
  imports: [NotificationOutboxModule, TaskModule],
  controllers: [SalesSupportController],
  providers: [SalesSupportService],
  exports: [SalesSupportService],
})
export class SalesSupportModule {}
