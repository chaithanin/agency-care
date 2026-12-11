import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { Crm360Module } from '../crm360/crm360.module';
import { ManagementModule } from '../management/management.module';
import { WorkLedgerModule } from '../work-ledger/work-ledger.module';
import { ManagerReportController } from './manager-report.controller';
import { ManagerReportService } from './manager-report.service';
import { AgencyTeamService } from './agency-team.service';

@Module({
  // WorkLedgerModule: the sellers' work and the rooms of Mango and Booking, as KPI and the Seller Report count them
  imports: [PrismaModule, Crm360Module, ManagementModule, WorkLedgerModule],
  controllers: [ManagerReportController],
  providers: [ManagerReportService, AgencyTeamService],
})
export class ManagerReportModule {}
