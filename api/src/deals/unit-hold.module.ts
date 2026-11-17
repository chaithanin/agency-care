import { Global, Module } from '@nestjs/common';
import { UnitHoldService } from './unit-hold.service';

// @Global, like PrismaModule and RealtimeModule, which are all it needs. A deal's stage is written
// from five services; none of them should have to import DealsModule (and some cannot, without a
// cycle) to keep the unit hold in step with it.
@Global()
@Module({
  providers: [UnitHoldService],
  exports: [UnitHoldService],
})
export class UnitHoldModule {}
