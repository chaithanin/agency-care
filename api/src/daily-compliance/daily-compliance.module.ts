import { Module } from '@nestjs/common';
import { DailyComplianceService } from './daily-compliance.service';
import { DailyComplianceController } from './daily-compliance.controller';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [NotificationModule],
  controllers: [DailyComplianceController],
  providers: [DailyComplianceService, PrismaService],
})
export class DailyComplianceModule {}
