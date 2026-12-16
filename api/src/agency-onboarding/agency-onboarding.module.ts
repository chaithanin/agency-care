import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { TaskLinkModule } from '../task-link/task-link.module';
import { AgencyOnboardingController } from './agency-onboarding.controller';
import { AgencyOnboardingService } from './agency-onboarding.service';
import { OnboardingChecklistController } from './onboarding-checklist.controller';
import { OnboardingChecklistService } from './onboarding-checklist.service';

// StorageModule เป็น @Global จึงไม่ต้อง import ที่นี่
// TaskLinkModule: the plan task belongs to the onboarding and closes with it (onboarding-work.rules.ts).
// It depends on Prisma only, so the modules that import this one still cannot loop.
// The checklist topics managers keep (2026-12-15, #44) are a controller and a service of their own.
@Module({
  imports: [PrismaModule, AuditModule, TaskLinkModule],
  controllers: [AgencyOnboardingController, OnboardingChecklistController],
  providers: [AgencyOnboardingService, OnboardingChecklistService],
  exports: [AgencyOnboardingService],
})
export class AgencyOnboardingModule {}
