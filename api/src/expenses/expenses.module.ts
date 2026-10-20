import { Module } from '@nestjs/common';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';
import { StorageModule } from '../storage/storage.module';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';

@Module({
  imports: [StorageModule, NotificationOutboxModule],
  controllers: [ExpensesController],
  providers: [ExpensesService],
  exports: [ExpensesService],
})
export class ExpensesModule {}
