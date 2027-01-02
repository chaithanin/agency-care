import { Module } from '@nestjs/common';
import { NotificationModule } from '../notification/notification.module';
import { MarketingContentController } from './marketing-content.controller';
import { MarketingContentService } from './marketing-content.service';

/**
 * Marketing Content Planner (owner, 2026-12-30): part 1 of the new Marketing section. The plan of all
 * seven parts, and where each existing Marketing feature fits, is docs/MARKETING_SECTION_PLAN.md.
 */
@Module({
  imports: [NotificationModule],
  controllers: [MarketingContentController],
  providers: [MarketingContentService],
  // the Marketing chat reads and makes items as the planner does (2027-01-02)
  exports: [MarketingContentService],
})
export class MarketingContentModule {}
