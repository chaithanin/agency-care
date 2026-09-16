import { Module } from '@nestjs/common';
import { AgencyPromotionService } from './agency-promotion.service';
import { AgencyPromotionByAgencyController, AgencyPromotionController } from './agency-promotion.controller';

@Module({
  controllers: [AgencyPromotionController, AgencyPromotionByAgencyController],
  providers: [AgencyPromotionService],
  exports: [AgencyPromotionService],
})
export class AgencyPromotionModule {}
