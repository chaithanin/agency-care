import { Module } from '@nestjs/common';
import { AssignmentPlanService } from './assignment-plan.service';
import { AssignmentPlanController } from './assignment-plan.controller';
import { AgencyOnboardingModule } from '../agency-onboarding/agency-onboarding.module';

@Module({
  imports: [AgencyOnboardingModule],
  providers: [AssignmentPlanService],
  controllers: [AssignmentPlanController],
})
export class AssignmentPlanModule {}
