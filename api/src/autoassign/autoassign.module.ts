import { Module } from '@nestjs/common';
import { AutoAssignService } from './autoassign.service';
import { AutoAssignController } from './autoassign.controller';
import { AgencyOnboardingModule } from '../agency-onboarding/agency-onboarding.module';

@Module({
  imports: [AgencyOnboardingModule],
  controllers: [AutoAssignController],
  providers: [AutoAssignService],
})
export class AutoAssignModule {}
