import { Module } from '@nestjs/common';
import { AgencyTransferService } from './agency-transfer.service';
import { AgencyTransferController } from './agency-transfer.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [PrismaModule, AuditModule, RealtimeModule, NotificationModule],
  controllers: [AgencyTransferController],
  providers: [AgencyTransferService],
})
export class AgencyTransferModule {}
