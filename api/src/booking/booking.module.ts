import { Module } from '@nestjs/common';
import { BookingController } from './booking.controller';
import { BookingService } from './booking.service';
import { PrismaModule } from '../prisma/prisma.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { CommissionModule } from '../commission/commission.module';

@Module({
  imports: [PrismaModule, RealtimeModule, CommissionModule],
  controllers: [BookingController],
  providers: [BookingService],
})
export class BookingModule {}
