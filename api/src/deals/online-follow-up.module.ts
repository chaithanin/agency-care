import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';
import { AutomationModule } from '../automation/automation.module';
import { DealsModule } from './deals.module';
import { OnlineFollowUpController, OnlineFollowUpService } from './online-follow-up.service';
import { FollowUpDailyService } from './follow-up-daily.service';

/**
 * The follow-up rules of 2026-12-09 (53.jpg): the online deal's 3-day follow-up and its report, and the
 * seller's daily follow-up list. Beside DealsModule rather than in it: it uses DealsService (the deal's
 * own access rule and its one follow-up task), and AutomationModule for what a General Note sets on
 * the customer. AuditModule is global.
 */
@Module({
  imports: [PrismaModule, NotificationModule, DealsModule, AutomationModule],
  controllers: [OnlineFollowUpController],
  providers: [OnlineFollowUpService, FollowUpDailyService],
})
export class OnlineFollowUpModule {}
