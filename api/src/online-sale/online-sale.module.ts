import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';
import { CustomerLeadModule } from '../customer-lead/customer-lead.module';
import { OnlineSaleController } from './online-sale.controller';
import { OnlineSaleService } from './online-sale.service';
import { OnlineQueueService } from './online-queue.service';
import { OnlineSourcesService } from './online-sources.service';
import { OnlineLeadRulesService } from './lead-rules.service';
import { OnlineTeamService } from './online-team.service';
import { OnlineArrivalModule } from './online-arrival';
import { OnlineSummaryService } from './online-summary.service';

/**
 * Online Sale, phase 1 (2026-11-27): the online-lead queue, assignment, dashboard and the 1-hour reminders.
 * The online-lead rules and the team's figures (2026-12-10); the rules answer OnlineArrival, which every intake calls.
 */
@Module({
  imports: [PrismaModule, NotificationOutboxModule, CustomerLeadModule, OnlineArrivalModule],
  controllers: [OnlineSaleController],
  providers: [OnlineSaleService, OnlineQueueService, OnlineSourcesService, OnlineSummaryService, OnlineLeadRulesService, OnlineTeamService],
  exports: [OnlineSaleService],
})
export class OnlineSaleModule {}
