import { Module } from '@nestjs/common';
import { AgencyModule } from '../../agency/agency.module';
import { NotificationOutboxModule } from '../../notification-outbox/outbox.module';
import { BookingWebhookController } from './booking-webhook.controller';
import { BookingWebhookService } from './booking-webhook.service';
import { AgencyActivityController } from './agency-activity.controller';
import { AgencyActivityService } from './agency-activity.service';
import { AgencyActivityScheduler } from './agency-activity.scheduler';
import { DiscountRequestService } from './discount-request.service';
import { DiscountDecisionOutboxService } from './discount-decision-outbox.service';

/**
 * เชื่อมต่อระบบ Booking (booking.chaithanin.com)
 * - รับ webhook การจองมาอัปเดตยอดขายเอเจนซี่ (docs/BOOKING_INTEGRATION.md)
 * - รับกิจกรรมเอเจนซี่ + คำขอส่วนลด และส่งผลอนุมัติกลับ (docs/AGENCY_QUOTATION_DISCOUNT_REQUIREMENTS.md)
 */
@Module({
  imports: [AgencyModule, NotificationOutboxModule],
  controllers: [BookingWebhookController, AgencyActivityController],
  providers: [BookingWebhookService, AgencyActivityService, AgencyActivityScheduler, DiscountRequestService, DiscountDecisionOutboxService],
  exports: [BookingWebhookService],
})
export class BookingIntegrationModule {}
