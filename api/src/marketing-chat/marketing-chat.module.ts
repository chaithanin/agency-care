import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketingContentModule } from '../marketing-content/marketing-content.module';
import { SeoRankingModule } from '../seo-ranking/seo-ranking.module';
import { MarketingReportModule } from '../marketing-report/marketing-report.module';
import { SocialCenterModule } from '../social-center/social-center.module';
import { MarketingChatController } from './marketing-chat.controller';
import { MarketingChatService } from './marketing-chat.service';

/**
 * The Marketing AI chat (owner, 2027-01-02). It reads and acts through the pages' own services: the
 * Content Planner, SEO Ranking, the Marketing Report and the Social Center.
 */
@Module({
  imports: [PrismaModule, MarketingContentModule, SeoRankingModule, MarketingReportModule, SocialCenterModule],
  controllers: [MarketingChatController],
  providers: [MarketingChatService],
})
export class MarketingChatModule {}
