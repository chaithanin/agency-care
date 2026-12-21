import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BookingSyncController, BookingSsoController } from './booking-sync.controller';
import { BookingSyncService } from './booking-sync.service';
import { BookingSsoService } from './booking-sso.service';

/**
 * Marketing Materials, phase P2: Booking's agency logins and projects come here, and an agency signs
 * in through Booking. Everything is off until its switch is set (see the two services).
 */
@Module({
  imports: [AuthModule],
  controllers: [BookingSyncController, BookingSsoController],
  providers: [BookingSyncService, BookingSsoService],
})
export class BookingSyncModule {}
