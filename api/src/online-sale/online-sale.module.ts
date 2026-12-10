import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';
import { CustomerLeadModule } from '../customer-lead/customer-lead.module';
import { OnlineSaleController } from './online-sale.controller';
import { OnlineSaleService } from './online-sale.service';
import { OnlineQueueService } from './online-queue.service';
import { OnlineSourcesService } from './online-sources.service';
import { OnlineSummaryService } from './online-summary.service';

/** Online Sale, phase 1 (2026-11-27): the online-lead queue, assignment, dashboard and the 1-hour reminders. */
@Module({
  imports: [PrismaModule, NotificationOutboxModule, CustomerLeadModule],
  controllers: [OnlineSaleController],
  providers: [OnlineSaleService, OnlineQueueService, OnlineSourcesService, OnlineSummaryService],
  exports: [OnlineSaleService],
})
export class OnlineSaleModule {}
