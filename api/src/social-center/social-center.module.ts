import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { SocialCenterController } from './social-center.controller';
import { SocialAccountsService } from './social-accounts.service';
import { SocialPostsService } from './social-posts.service';
import { SocialWorkspaceService } from './social-workspace.service';
import { SocialPlanService } from './social-plan.service';
import { NotificationModule } from '../notification/notification.module';

/**
 * Social Media Management Center (owner, 2026-11-27): manual personal accounts and guided
 * publishing, built beside the older Social Media module (api/src/social), which keeps the API
 * connections and their publishing queue.
 */
@Module({
  imports: [PrismaModule, NotificationModule],
  controllers: [SocialCenterController],
  providers: [SocialAccountsService, SocialPostsService, SocialWorkspaceService, SocialPlanService],
  exports: [SocialAccountsService],
})
export class SocialCenterModule {}
