import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';
import { MetaModule } from '../integrations/meta/meta.module';
import { StorageModule } from '../storage/storage.module';
import { MarketingCenterController } from './marketing-center.controller';
import { MarketingCenterService } from './marketing-center.service';
import { MarketingPlanController } from './marketing-plan.controller';
import { MarketingPlanService } from './marketing-plan.service';
import { MetaPublishService } from './meta-publish.service';
import { MetaCapiService } from './meta-capi.service';
import { MetaAudienceService } from './meta-audience.service';
import { MarketingDataController } from './marketing-data.controller';
import { CreativeResultsController } from './creative-results.controller';
import { CreativeLibraryService } from './creative-library.service';
import { CampaignResultsService } from './campaign-results.service';

/** Marketing Center: campaigns (phase 1, read only), budgets, drafts, approvals (phase 3), publishing (phase 4). */
@Module({
  imports: [PrismaModule, NotificationModule, MetaModule, StorageModule],
  controllers: [MarketingCenterController, MarketingPlanController, MarketingDataController, CreativeResultsController],
  providers: [MarketingCenterService, MarketingPlanService, MetaPublishService, MetaCapiService, MetaAudienceService, CreativeLibraryService, CampaignResultsService],
  exports: [MarketingPlanService, MetaPublishService],
})
export class MarketingCenterModule {}
