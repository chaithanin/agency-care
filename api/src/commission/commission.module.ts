import { Module } from '@nestjs/common';
import { CommissionController } from './commission.controller';
import { CommissionService } from './commission.service';
import { CommissionSettingsController } from './commission-settings.controller';
import { CommissionSettingsService } from './commission-settings.service';

// PrismaModule, AuditModule and RealtimeModule are @Global — nothing else is needed here.
// Nothing is imported from DealsModule or BookingModule: those two import THIS one for the
// sold-deal and price-change hooks, so the dependency runs one way only.
@Module({
  controllers: [CommissionController, CommissionSettingsController],
  providers: [CommissionService, CommissionSettingsService],
  exports: [CommissionService, CommissionSettingsService],
})
export class CommissionModule {}
