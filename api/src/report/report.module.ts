import { Module } from '@nestjs/common';
import { ReportController } from './report.controller';
import { ReportService } from './report.service';
import { WorkLedgerModule } from '../work-ledger/work-ledger.module';

@Module({
  imports: [WorkLedgerModule], // RoomSalesService: the rooms of Mango and Booking, for Sale Status
  controllers: [ReportController],
  providers: [ReportService],
})
export class ReportModule {}
