import { AgencyOnboardingModule } from '../agency-onboarding/agency-onboarding.module';
import { Module } from '@nestjs/common';
import { AgencyService } from './agency.service';
import { AgencyController } from './agency.controller';
import { AgencyScoreService } from './agency-score.service';
import { CustomersBroughtService } from './customers-brought.service';
import { AgencyLogoService } from './agency-logo.service';
import { NotificationModule } from '../notification/notification.module';
import { StorageModule } from '../storage/storage.module';
import { IntegrationModule } from '../integration/integration.module';
import { LineRichMenuModule } from '../line-rich-menu/line-rich-menu.module';

@Module({
  // AgencyOnboardingModule depends on Prisma and Audit only, so importing it here cannot loop.
  imports: [NotificationModule, StorageModule, IntegrationModule, LineRichMenuModule, AgencyOnboardingModule],
  controllers: [AgencyController],
  providers: [AgencyService, AgencyScoreService, CustomersBroughtService, AgencyLogoService],
  exports: [AgencyService, AgencyScoreService],
})
export class AgencyModule {}
