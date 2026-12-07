import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { Crm360Module } from '../crm360/crm360.module';
import { ManagementModule } from '../management/management.module';
import { DealsModule } from '../deals/deals.module';
import { ManagerReportController } from './manager-report.controller';
import { ManagerReportService } from './manager-report.service';

@Module({
  // DealsModule for SellerLinkService: who a Mango seller name is, as the Mango sales report decides it
  imports: [PrismaModule, Crm360Module, ManagementModule, DealsModule],
  controllers: [ManagerReportController],
  providers: [ManagerReportService],
})
export class ManagerReportModule {}
