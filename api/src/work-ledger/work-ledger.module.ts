import { Module } from '@nestjs/common';
import { DealsModule } from '../deals/deals.module';
import { BookingIntegrationModule } from '../integrations/booking/booking-integration.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RoomSalesService } from './room-sales.service';
import { WorkLedgerController } from './work-ledger.controller';
import { WorkLedgerService } from './work-ledger.service';

@Module({
  // DealsModule for SellerLinkService: who a seller name of Mango or Booking is
  imports: [PrismaModule, DealsModule, BookingIntegrationModule],
  controllers: [WorkLedgerController],
  providers: [RoomSalesService, WorkLedgerService],
  exports: [RoomSalesService, WorkLedgerService],
})
export class WorkLedgerModule {}
