import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { DealsModule } from '../../deals/deals.module';
import { MangoSalesController } from './mango-sales.controller';
import { MangoSalesService } from './mango-sales.service';

/**
 * Mango RE read-only sales (owner, 2026-10-17).
 *
 * Separate from `integrations/mango`, which is the INBOUND direction — endpoints for Mango to push
 * units and bookings to us, still waiting on a token. This module is the other way round, and it is
 * the one that answers "who sold which room last month": it pulls, the way CollectPro pulls.
 *
 * DealsModule is imported for `SellerLinkService`: a Mango seller name goes through the same
 * administrator-made mapping as an imported deal's seller, so one place decides who a name is.
 * AuditModule is @Global.
 */
@Module({
  imports: [PrismaModule, DealsModule],
  controllers: [MangoSalesController],
  providers: [MangoSalesService],
  exports: [MangoSalesService],
})
export class MangoReModule {}
