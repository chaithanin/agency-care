import { Module } from '@nestjs/common';
import { OfficeVisitController } from './office-visit.controller';
import { VisitRecordsController } from './visit-records.controller';
import { VisitRecordsService } from './visit-records.service';
import { OfficeVisitService } from './office-visit.service';
import { PrismaModule } from '../prisma/prisma.module';
import { AutomationModule } from '../automation/automation.module';
import { NotificationModule } from '../notification/notification.module';
import { SellerFollowUpModule } from '../seller-follow-up/seller-follow-up.module';

@Module({
  imports: [PrismaModule, AutomationModule, NotificationModule, SellerFollowUpModule],
  controllers: [OfficeVisitController, VisitRecordsController],
  providers: [OfficeVisitService, VisitRecordsService],
  exports: [OfficeVisitService, VisitRecordsService],
})
export class OfficeVisitModule {}
