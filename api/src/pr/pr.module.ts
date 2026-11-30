import { Module } from '@nestjs/common';
import { PrService } from './pr.service';
import { PrController } from './pr.controller';
import { InventoryModule } from '../inventory/inventory.module';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';
import { TaskLinkModule } from '../task-link/task-link.module';
import { PrTaskLinkService } from './pr-task-link.service';

@Module({
  imports: [InventoryModule, NotificationOutboxModule, TaskLinkModule], // module 2 posts stock receipts through the inventory ledger; module 8 events
  controllers: [PrController],
  // the Management task each new PR opens (owner, 2026-11-30)
  providers: [PrService, PrTaskLinkService],
  exports: [PrService],
})
export class PrModule {}
