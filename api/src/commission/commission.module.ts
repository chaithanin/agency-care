import { Module } from '@nestjs/common';
import { CommissionController } from './commission.controller';
import { CommissionService } from './commission.service';

// PrismaModule, AuditModule and RealtimeModule are @Global — nothing else is needed here.
// Nothing is imported from DealsModule or BookingModule: those two import THIS one for the
// sold-deal and price-change hooks, so the dependency runs one way only.
@Module({
  controllers: [CommissionController],
  providers: [CommissionService],
  exports: [CommissionService],
})
export class CommissionModule {}
