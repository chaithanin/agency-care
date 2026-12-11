import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { TaskLinkModule } from '../task-link/task-link.module';
import { AgencyOnboardingController } from './agency-onboarding.controller';
import { AgencyOnboardingService } from './agency-onboarding.service';

// StorageModule เป็น @Global จึงไม่ต้อง import ที่นี่
// TaskLinkModule: the plan task belongs to the onboarding and closes with it (onboarding-work.rules.ts).
// It depends on Prisma only, so the modules that import this one still cannot loop.
@Module({
  imports: [PrismaModule, AuditModule, TaskLinkModule],
  controllers: [AgencyOnboardingController],
  providers: [AgencyOnboardingService],
  exports: [AgencyOnboardingService],
})
export class AgencyOnboardingModule {}
