import { Module } from '@nestjs/common';
import { DealsController } from './deals.controller';
import { DealsService } from './deals.service';
import { DealsScheduler } from './deals.scheduler';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';

// AuditModule + RealtimeModule เป็น @Global → ไม่ต้อง import ที่นี่
// NotificationModule ไม่ใช่ global → import เพื่อใช้ createInApp (แจ้งเตือน won/lost + digest)
@Module({
  imports: [PrismaModule, NotificationModule],
  controllers: [DealsController],
  providers: [DealsService, DealsScheduler],
  exports: [DealsService], // ให้ customer-lead สร้าง deal อัตโนมัติตอนสร้าง lead
})
export class DealsModule {}
