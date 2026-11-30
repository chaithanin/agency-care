import { Module } from '@nestjs/common';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';
import { StorageModule } from '../storage/storage.module';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';
import { TaskLinkModule } from '../task-link/task-link.module';
import { ExpenseTaskLinkService } from './expense-task-link.service';

@Module({
  imports: [StorageModule, NotificationOutboxModule, TaskLinkModule],
  controllers: [ExpensesController],
  // the claim and the Management task it opens once submitted (owner, 2026-11-30)
  providers: [ExpensesService, ExpenseTaskLinkService],
  exports: [ExpensesService],
})
export class ExpensesModule {}
