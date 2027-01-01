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
import { AssignmentModule } from '../assignment/assignment.module';
import { AgencyFromVisitService } from './agency-from-visit.service';

@Module({
  // AgencyOnboardingModule depends on Prisma and Audit only, so importing it here cannot loop.
  // AssignmentModule imports AgencyOnboardingModule only, so this cannot loop either (Add information's
  // New Agency gives the new agency its seller: agency-from-visit.service.ts).
  imports: [NotificationModule, StorageModule, IntegrationModule, LineRichMenuModule, AgencyOnboardingModule, AssignmentModule],
  controllers: [AgencyController],
  providers: [AgencyService, AgencyScoreService, CustomersBroughtService, AgencyLogoService, AgencyFromVisitService],
  exports: [AgencyService, AgencyScoreService],
})
export class AgencyModule {}
