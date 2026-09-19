import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';

// Exported so modules 2 (PR receipt) and 4 (distribution) post through the one
// ledger path instead of touching balances themselves.
@Module({
  imports: [PrismaModule, NotificationOutboxModule], // module 8: stock_low
  controllers: [InventoryController],
  providers: [InventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
