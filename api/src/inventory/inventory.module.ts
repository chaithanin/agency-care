import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';
import { MaterialsInventoryController } from './materials-inventory.controller';
import { MaterialsInventoryService } from './materials-inventory.service';

// Exported so modules 2 (PR receipt) and 4 (distribution) post through the one
// ledger path instead of touching balances themselves.
// Materials inventory (#34): suppliers, assets, damage, QR, import/export and reports, beside the
// ledger and through it. CustomerSightService (seller materials) is global.
@Module({
  imports: [PrismaModule, NotificationOutboxModule], // module 8: stock_low
  controllers: [InventoryController, MaterialsInventoryController],
  providers: [InventoryService, MaterialsInventoryService],
  exports: [InventoryService],
})
export class InventoryModule {}
