import { Module } from '@nestjs/common';
import { AgencyModule } from '../../agency/agency.module';
import { NotificationModule } from '../../notification/notification.module';
import { BookingWebhookController } from './booking-webhook.controller';
import { BookingWebhookService } from './booking-webhook.service';

/** เชื่อมต่อระบบ Booking (booking.chaithanin.com) — รับ webhook การจองมาอัปเดตยอดขายเอเจนซี่ */
@Module({
  imports: [AgencyModule, NotificationModule],
  controllers: [BookingWebhookController],
  providers: [BookingWebhookService],
  exports: [BookingWebhookService],
})
export class BookingIntegrationModule {}
