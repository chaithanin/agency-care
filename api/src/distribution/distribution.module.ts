import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { InventoryModule } from '../inventory/inventory.module';
import { DistributionController } from './distribution.controller';
import { DistributionService } from './distribution.service';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';

// StorageModule is @Global; InventoryModule provides the ledger the deduction posts through.
@Module({
  imports: [PrismaModule, InventoryModule, NotificationOutboxModule], // module 8: stock_distributed
  controllers: [DistributionController],
  providers: [DistributionService],
  exports: [DistributionService],
})
export class DistributionModule {}
