import { Module } from '@nestjs/common';
import { PrService } from './pr.service';
import { PrController } from './pr.controller';
import { InventoryModule } from '../inventory/inventory.module';

@Module({
  imports: [InventoryModule], // module 2 posts stock receipts through the inventory ledger
  controllers: [PrController],
  providers: [PrService],
  exports: [PrService],
})
export class PrModule {}
