import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { SocialController } from './social.controller';
import { SocialAccountService } from './social-account.service';
import { SocialPostService } from './social-post.service';
import { SocialAiService } from './social-ai.service';
import { SocialAnalyticsService } from './social-analytics.service';
import { SocialScheduler } from './social.scheduler';
import { ProviderFactory } from './providers/provider.factory';
import { SocialMediaService } from './social-media.service';

// Social Media Management / Social Publisher. Reuses global AuditModule, RealtimeModule, StorageModule
// (all @Global) — only PrismaModule needs importing. Registered in app.module.ts.
@Module({
  imports: [PrismaModule],
  controllers: [SocialController],
  providers: [
    ProviderFactory,
    SocialAccountService,
    SocialPostService,
    SocialAiService,
    SocialAnalyticsService,
    SocialScheduler,
    SocialMediaService,
  ],
  exports: [SocialAccountService, SocialPostService],
})
export class SocialModule {}
