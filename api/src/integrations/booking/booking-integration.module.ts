import { Module } from '@nestjs/common';
import { AgencyModule } from '../../agency/agency.module';
import { NotificationModule } from '../../notification/notification.module';
import { NotificationOutboxModule } from '../../notification-outbox/outbox.module';
import { SalesSupportModule } from '../../sales-support/sales-support.module';
import { BookingWebhookController } from './booking-webhook.controller';
import { BookingWebhookService } from './booking-webhook.service';
import { BookingQuotationsService } from './booking-quotations.service';
import { BookingUnitsService } from './booking-units.service';
import { AgencyActivityController } from './agency-activity.controller';
import { AgencyActivityService } from './agency-activity.service';
import { DiscountRequestService } from './discount-request.service';
import { DiscountDecisionOutboxService } from './discount-decision-outbox.service';

/**
 * เชื่อมต่อระบบ Booking (booking.chaithanin.com)
 * - รับ webhook การจองมาอัปเดตยอดขายเอเจนซี่ (docs/BOOKING_INTEGRATION.md)
 * - รับกิจกรรมเอเจนซี่ + คำขอส่วนลด และส่งผลอนุมัติกลับ (docs/AGENCY_QUOTATION_DISCOUNT_REQUIREMENTS.md)
 * - รับคำขอ Sales support ส่งเป็นงานให้เซลส์และหัวหน้า (docs/SALES_SUPPORT_REQUESTS.md)
 */
@Module({
  imports: [AgencyModule, NotificationModule, NotificationOutboxModule, SalesSupportModule],
  controllers: [BookingWebhookController, AgencyActivityController],
  providers: [
    BookingWebhookService, BookingQuotationsService, BookingUnitsService,
    AgencyActivityService, DiscountRequestService, DiscountDecisionOutboxService,
  ],
  exports: [BookingWebhookService, BookingUnitsService],
})
export class BookingIntegrationModule {}
