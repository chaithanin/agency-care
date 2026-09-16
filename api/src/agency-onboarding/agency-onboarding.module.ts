import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { AgencyOnboardingController } from './agency-onboarding.controller';
import { AgencyOnboardingService } from './agency-onboarding.service';

// StorageModule เป็น @Global จึงไม่ต้อง import ที่นี่
@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [AgencyOnboardingController],
  providers: [AgencyOnboardingService],
  exports: [AgencyOnboardingService],
})
export class AgencyOnboardingModule {}
