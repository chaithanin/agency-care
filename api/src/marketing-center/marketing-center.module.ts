import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MarketingCenterController } from './marketing-center.controller';
import { MarketingCenterService } from './marketing-center.service';

/** Marketing Center, read only (2026-11-26, Meta Ads Management Center phase 1). */
@Module({
  imports: [PrismaModule],
  controllers: [MarketingCenterController],
  providers: [MarketingCenterService],
})
export class MarketingCenterModule {}
