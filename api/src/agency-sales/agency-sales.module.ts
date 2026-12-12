import { Module } from '@nestjs/common';
import { AgencySalesController } from './agency-sales.controller';
import { AgencySalesService } from './agency-sales.service';
import { CommissionModule } from '../commission/commission.module';

// CommissionModule for the company's default rates (the "From Mango sales" commission view). It
// imports nothing itself, so this adds no cycle.
@Module({
  imports: [CommissionModule],
  controllers: [AgencySalesController],
  providers: [AgencySalesService],
})
export class AgencySalesModule {}
