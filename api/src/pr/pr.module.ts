import { Module } from '@nestjs/common';
import { PrService } from './pr.service';
import { PrController } from './pr.controller';
import { InventoryModule } from '../inventory/inventory.module';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';

@Module({
  imports: [InventoryModule, NotificationOutboxModule], // module 2 posts stock receipts through the inventory ledger; module 8 events
  controllers: [PrController],
  providers: [PrService],
  exports: [PrService],
})
export class PrModule {}
