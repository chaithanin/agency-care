import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { HoldingController } from './holding.controller';
import { HoldingService } from './holding.service';
import { HoldingReminders } from './holding.reminders';
import { RefundService } from './refund.service';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';

// Phase 1: the record, the period, the list and the dashboard. The follow-ups, the refund
// workflow and the reports attach to this in later phases, which is why the service is exported.
@Module({
  imports: [PrismaModule, AuditModule, NotificationOutboxModule],
  controllers: [HoldingController],
  providers: [HoldingService, HoldingReminders, RefundService],
  exports: [HoldingService, RefundService],
})
export class HoldingModule {}
