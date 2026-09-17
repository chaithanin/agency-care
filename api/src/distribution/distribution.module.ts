import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { InventoryModule } from '../inventory/inventory.module';
import { DistributionController } from './distribution.controller';
import { DistributionService } from './distribution.service';

// StorageModule is @Global; InventoryModule provides the ledger the deduction posts through.
@Module({
  imports: [PrismaModule, InventoryModule],
  controllers: [DistributionController],
  providers: [DistributionService],
  exports: [DistributionService],
})
export class DistributionModule {}
