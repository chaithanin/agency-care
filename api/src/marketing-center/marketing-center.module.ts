import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';
import { MetaModule } from '../integrations/meta/meta.module';
import { MarketingCenterController } from './marketing-center.controller';
import { MarketingCenterService } from './marketing-center.service';
import { MarketingPlanController } from './marketing-plan.controller';
import { MarketingPlanService } from './marketing-plan.service';

/** Marketing Center: campaigns (phase 1, read only) and budgets, drafts, approvals (phase 3). */
@Module({
  imports: [PrismaModule, NotificationModule, MetaModule],
  controllers: [MarketingCenterController, MarketingPlanController],
  providers: [MarketingCenterService, MarketingPlanService],
  exports: [MarketingPlanService],
})
export class MarketingCenterModule {}
