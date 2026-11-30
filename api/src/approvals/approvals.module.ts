import { Module } from '@nestjs/common';
import { ApprovalsController } from './approvals.controller';
import { NotificationModule } from '../notification/notification.module';
import { ExpensesModule } from '../expenses/expenses.module';
import { AgencyModule } from '../agency/agency.module';
import { LeaveModule } from '../leave/leave.module';
import { PrModule } from '../pr/pr.module';
import { DocsModule } from '../docs/docs.module';
import { TaskLinkModule } from '../task-link/task-link.module';
import { ApprovalRequestService } from './approval-request.service';
import { ApprovalTaskLinkService } from './approval-task-link.service';

@Module({
  imports: [NotificationModule, ExpensesModule, AgencyModule, LeaveModule, PrModule, DocsModule, TaskLinkModule],
  controllers: [ApprovalsController],
  // the general request and the Management task it opens (owner, 2026-11-30)
  providers: [ApprovalRequestService, ApprovalTaskLinkService],
})
export class ApprovalsModule {}
