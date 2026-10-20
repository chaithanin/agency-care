import { Module } from '@nestjs/common';
import { ApprovalsController } from './approvals.controller';
import { NotificationModule } from '../notification/notification.module';
import { ExpensesModule } from '../expenses/expenses.module';

@Module({
  imports: [NotificationModule, ExpensesModule],
  controllers: [ApprovalsController],
  providers: [],
})
export class ApprovalsModule {}
