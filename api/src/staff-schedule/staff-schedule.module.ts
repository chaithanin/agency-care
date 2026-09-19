import { Module } from '@nestjs/common';
import { StaffScheduleController } from './staff-schedule.controller';
import { StaffScheduleService } from './staff-schedule.service';
import { PrismaModule } from '../prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  controllers: [StaffScheduleController],
  providers: [StaffScheduleService],
})
export class StaffScheduleModule {}
