import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { WorkLedgerModule } from '../work-ledger/work-ledger.module';
import { IntelligenceController, IntelligenceRoleGuard } from './intelligence.controller';
import { IntelligenceService } from './intelligence.service';

/**
 * The Management Dashboard (owner, 2026-12-24). It reads; it writes nothing and sends nothing.
 * WorkVisibilityService and CustomerSightService come from their global modules.
 */
@Module({
  imports: [PrismaModule, WorkLedgerModule],
  controllers: [IntelligenceController],
  providers: [IntelligenceService, IntelligenceRoleGuard],
})
export class IntelligenceModule {}
