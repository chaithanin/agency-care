import { Global, Module } from '@nestjs/common';
import { RingHoursService } from './ring-hours.service';

// Global: every ring asks the same "may this person be rung now?" (ring-hours.rules.ts) - the bell,
// the phone push, the outbox, the follow-up ring, the sales support banner. PrismaModule is global.
@Global()
@Module({
  providers: [RingHoursService],
  exports: [RingHoursService],
})
export class RingHoursModule {}
