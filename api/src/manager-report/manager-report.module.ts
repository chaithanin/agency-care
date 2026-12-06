import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { Crm360Module } from '../crm360/crm360.module';
import { ManagementModule } from '../management/management.module';
import { ManagerReportController } from './manager-report.controller';
import { ManagerReportService } from './manager-report.service';

@Module({
  imports: [PrismaModule, Crm360Module, ManagementModule],
  controllers: [ManagerReportController],
  providers: [ManagerReportService],
})
export class ManagerReportModule {}
