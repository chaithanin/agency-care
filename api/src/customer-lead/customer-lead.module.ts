import { Module } from '@nestjs/common';
import { CustomerLeadController } from './customer-lead.controller';
import { CustomerLeadService } from './customer-lead.service';
import { PrismaModule } from '../prisma/prisma.module';
import { VenioModule } from '../venio/venio.module';
import { DealsModule } from '../deals/deals.module';

@Module({
  imports: [PrismaModule, VenioModule, DealsModule],
  controllers: [CustomerLeadController],
  providers: [CustomerLeadService],
})
export class CustomerLeadModule {}
