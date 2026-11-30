import { Module } from '@nestjs/common';
import { AssignmentService } from './assignment.service';
import { AssignmentController } from './assignment.controller';
import { AssignmentPlannerService } from './assignment-planner.service';
import { AgencyOnboardingModule } from '../agency-onboarding/agency-onboarding.module';

@Module({
  imports: [AgencyOnboardingModule],
  controllers: [AssignmentController],
  // AgencyAssignmentEngine and AutoRescheduleService were removed (2026-11-30): no route, cron or
  // service reached them but the uncalled routes removed with them.
  providers: [AssignmentService, AssignmentPlannerService],
  exports: [AssignmentService, AssignmentPlannerService],
})
export class AssignmentModule {}
