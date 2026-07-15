import { Module } from '@nestjs/common';
import { CustomerLeadController } from './customer-lead.controller';
import { CustomerLeadService } from './customer-lead.service';
import { PrismaModule } from '../prisma/prisma.module';
import { VenioModule } from '../venio/venio.module';

@Module({
  imports: [PrismaModule, VenioModule],
  controllers: [CustomerLeadController],
  providers: [CustomerLeadService],
})
export class CustomerLeadModule {}
