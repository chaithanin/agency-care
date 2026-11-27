import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { SocialCenterController } from './social-center.controller';
import { SocialAccountsService } from './social-accounts.service';

/**
 * Social Media Management Center (owner, 2026-11-27): manual personal accounts and guided
 * publishing, built beside the older Social Media module (api/src/social), which keeps the API
 * connections and their publishing queue.
 */
@Module({
  imports: [PrismaModule],
  controllers: [SocialCenterController],
  providers: [SocialAccountsService],
  exports: [SocialAccountsService],
})
export class SocialCenterModule {}
