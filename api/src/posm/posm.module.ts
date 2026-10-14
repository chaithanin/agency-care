import { Module } from '@nestjs/common';
import { PosmService } from './posm.service';
import { PosmController } from './posm.controller';
import { InventoryModule } from '../inventory/inventory.module';

// AC-02: the media screens and the stock ledger are one module's worth of truth -
// POSM posts its corrections and handouts through InventoryService rather than
// writing the mirror column itself.
@Module({
  imports: [InventoryModule],
  controllers: [PosmController],
  providers: [PosmService],
})
export class PosmModule {}
