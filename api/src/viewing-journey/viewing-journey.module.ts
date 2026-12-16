import { Module } from '@nestjs/common';
import { DealsModule } from '../deals/deals.module';
import { SellerFollowUpModule } from '../seller-follow-up/seller-follow-up.module';
import { ViewingJourneyController } from './viewing-journey.controller';
import { ViewingJourneyService } from './viewing-journey.service';

/**
 * The after-viewing journey and the per-seller / per-agency pipeline (owner, 2026-12-15, #32). It rings
 * through the follow-up ring (SellerFollowUpModule) and counts deals with the Leads report (DealsModule).
 * Prisma, audit, realtime, the notification switches and customer sight are global.
 */
@Module({
  imports: [DealsModule, SellerFollowUpModule],
  controllers: [ViewingJourneyController],
  providers: [ViewingJourneyService],
})
export class ViewingJourneyModule {}
