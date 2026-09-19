import { Module } from '@nestjs/common';
import { DealPaymentsController, PaymentPlansController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { PaymentsScheduler } from './payments.scheduler';
import { NotificationModule } from '../notification/notification.module';

// PrismaModule, AuditModule, RealtimeModule and StorageModule are @Global — StorageService
// (savePrivate/getPrivate for receipts) is injected without importing it here. NotificationModule
// is not global, so it is imported for the reminder job's in-app notice.
@Module({
  imports: [NotificationModule],
  controllers: [PaymentPlansController, DealPaymentsController],
  providers: [PaymentsService, PaymentsScheduler],
  exports: [PaymentsService],
})
export class PaymentsModule {}
