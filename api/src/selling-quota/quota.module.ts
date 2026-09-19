import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { QuotaController } from './quota.controller';
import { QuotaService } from './quota.service';
import { NotificationOutboxModule } from '../notification-outbox/outbox.module';

@Module({
  imports: [PrismaModule, NotificationOutboxModule], // module 8: quota_unit_added / quota_unit_moved
  controllers: [QuotaController],
  providers: [QuotaService],
  exports: [QuotaService],
})
export class QuotaModule {}
