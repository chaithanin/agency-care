import { Module } from '@nestjs/common';
import { NotificationModule } from '../notification/notification.module';
import { InventoryModule } from '../inventory/inventory.module';
import { AgencyRequestTaskModule } from '../agency-request-task/agency-request-task.module';
import { MaterialRequestController } from './material-request.controller';
import { MaterialRequestService } from './material-request.service';

// InventoryModule for the ledger's one write path: a delivery deducts stock through it, never by
// touching a balance from here.
@Module({
  imports: [NotificationModule, InventoryModule, AgencyRequestTaskModule],
  providers: [MaterialRequestService],
  controllers: [MaterialRequestController],
})
export class MaterialRequestModule {}
