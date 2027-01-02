import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { SalesHoldingController } from './sales-holding.controller';
import { SalesHoldingService } from './sales-holding.service';

/** Sales & Holding (owner, 2027-01-02): Mango's sales report and the holding report as one page. */
@Module({
  imports: [PrismaModule],
  controllers: [SalesHoldingController],
  providers: [SalesHoldingService],
})
export class SalesHoldingModule {}
