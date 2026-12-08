import { Module } from '@nestjs/common'
import { KpiController } from './kpi.controller'
import { KpiService } from './kpi.service'
import { PrismaModule } from '../prisma/prisma.module'
import { WorkLedgerModule } from '../work-ledger/work-ledger.module'

@Module({
  imports: [PrismaModule, WorkLedgerModule],
  controllers: [KpiController],
  providers: [KpiService],
  exports: [KpiService],
})
export class KpiModule {}
