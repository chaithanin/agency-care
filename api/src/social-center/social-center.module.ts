import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { SocialCenterController } from './social-center.controller';
import { SocialAccountsService } from './social-accounts.service';
import { SocialPostsService } from './social-posts.service';
import { SocialWorkspaceService } from './social-workspace.service';
import { SocialPlanService } from './social-plan.service';
import { SocialOfficialService } from './social-official.service';
import { MetaModule } from '../integrations/meta/meta.module';
import { MarketingCenterModule } from '../marketing-center/marketing-center.module';
import { NotificationModule } from '../notification/notification.module';

/**
 * Social Media Management Center (owner, 2026-11-27): manual personal accounts and guided
 * publishing, built beside the older Social Media module (api/src/social), which keeps the API
 * connections and their publishing queue.
 */
@Module({
  imports: [PrismaModule, NotificationModule, MetaModule, MarketingCenterModule],
  controllers: [SocialCenterController],
  providers: [SocialAccountsService, SocialPostsService, SocialWorkspaceService, SocialPlanService, SocialOfficialService],
  // posts: the Marketing chat sends an approved Content item here for approval (2027-01-02)
  exports: [SocialAccountsService, SocialPostsService],
})
export class SocialCenterModule {}
