import { Module } from '@nestjs/common';
import { AgencyMatrixController } from './agency-matrix.controller';
import { AgencyMatrixService } from './agency-matrix.service';
import { PrismaModule } from '../prisma/prisma.module';
import { StorageModule } from '../storage/storage.module';
import { AgencyOnboardingModule } from '../agency-onboarding/agency-onboarding.module';
import { PlanCreatedModule } from '../plan-created/plan-created.module';

@Module({
  // AgencyOnboardingModule: the seller's onboardings on the matrix (it depends on Prisma, Audit and TaskLink only)
  // PlanCreatedModule: a mark that makes a plan tells the people chosen in the Notification Center (2026-12-12)
  imports: [PrismaModule, StorageModule, AgencyOnboardingModule, PlanCreatedModule],
  controllers: [AgencyMatrixController],
  providers: [AgencyMatrixService],
  exports: [AgencyMatrixService],   // AppointmentModule ใช้ sync สถานะ P/C/V/U
})
export class AgencyMatrixModule {}
