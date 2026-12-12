import { Module } from '@nestjs/common';
import { VisitService } from './visit.service';
import { VisitWorkflowService } from './visit-workflow.service';
import { ComplianceReminderService } from './compliance-reminder.service';
import { VisitController } from './visit.controller';
import { TaskModule } from '../task/task.module';
import { NotificationModule } from '../notification/notification.module';
import { AgencyOnboardingModule } from '../agency-onboarding/agency-onboarding.module';
import { HelpRequestModule } from '../help-request/help-request.module';

@Module({
  imports: [TaskModule, NotificationModule, AgencyOnboardingModule, HelpRequestModule],
  controllers: [VisitController],
  providers: [VisitService, VisitWorkflowService, ComplianceReminderService],
})
export class VisitModule {}
