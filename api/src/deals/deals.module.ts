import { Module } from '@nestjs/common';
import { DealsController } from './deals.controller';
import { DealsService } from './deals.service';
import { DealsScheduler } from './deals.scheduler';
import { SellerLinkService } from './seller-link.service';
import { SoldReportService } from './sold-report.service';
import { DepartedDealsService } from './departed-deals.service';
import { DealCalendarService } from './deal-calendar.service';
import { HoldFollowUpController, HoldFollowUpService } from './hold-follow-up.service';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';
import { CommissionModule } from '../commission/commission.module';
import { TagModule } from '../tag/tag.module';
import { TaskModule } from '../task/task.module';

// AuditModule + RealtimeModule เป็น @Global → ไม่ต้อง import ที่นี่
// NotificationModule ไม่ใช่ global → import เพื่อใช้ createInApp (แจ้งเตือน won/lost + digest)
@Module({
  imports: [PrismaModule, NotificationModule, CommissionModule, TagModule, TaskModule],
  controllers: [DealsController, HoldFollowUpController],
  providers: [DealsService, DealsScheduler, SellerLinkService, DepartedDealsService, DealCalendarService, SoldReportService, HoldFollowUpService],
  exports: [DealsService, SellerLinkService], // ให้ customer-lead สร้าง deal อัตโนมัติตอนสร้าง lead
})
export class DealsModule {}
