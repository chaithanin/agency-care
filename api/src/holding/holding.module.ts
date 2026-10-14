import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { HoldingController } from './holding.controller';
import { HoldingService } from './holding.service';

// Phase 1: the record, the period, the list and the dashboard. The follow-ups, the refund
// workflow and the reports attach to this in later phases, which is why the service is exported.
@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [HoldingController],
  providers: [HoldingService],
  exports: [HoldingService],
})
export class HoldingModule {}
