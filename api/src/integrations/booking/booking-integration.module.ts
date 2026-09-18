import { Module } from '@nestjs/common';
import { AgencyModule } from '../../agency/agency.module';
import { BookingWebhookController } from './booking-webhook.controller';
import { BookingWebhookService } from './booking-webhook.service';

/** เชื่อมต่อระบบ Booking (booking.chaithanin.com) — รับ webhook การจองมาอัปเดตยอดขายเอเจนซี่ */
@Module({
  imports: [AgencyModule],
  controllers: [BookingWebhookController],
  providers: [BookingWebhookService],
  exports: [BookingWebhookService],
})
export class BookingIntegrationModule {}
