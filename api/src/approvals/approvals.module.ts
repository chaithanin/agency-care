import { Module } from '@nestjs/common';
import { ApprovalsController } from './approvals.controller';
import { NotificationModule } from '../notification/notification.module';
import { ExpensesModule } from '../expenses/expenses.module';
import { AgencyModule } from '../agency/agency.module';
import { LeaveModule } from '../leave/leave.module';
import { PrModule } from '../pr/pr.module';
import { DocsModule } from '../docs/docs.module';

@Module({
  imports: [NotificationModule, ExpensesModule, AgencyModule, LeaveModule, PrModule, DocsModule],
  controllers: [ApprovalsController],
  providers: [],
})
export class ApprovalsModule {}
