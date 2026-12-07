import { Module } from '@nestjs/common';
import { CustomerLeadController } from './customer-lead.controller';
import { CustomerLeadService } from './customer-lead.service';
import { PrismaModule } from '../prisma/prisma.module';
import { VenioModule } from '../venio/venio.module';
import { DealsModule } from '../deals/deals.module';
import { AutomationModule } from '../automation/automation.module';
import { TagModule } from '../tag/tag.module';
import { TaskModule } from '../task/task.module';

@Module({
  imports: [PrismaModule, VenioModule, DealsModule, AutomationModule, TagModule, TaskModule],
  controllers: [CustomerLeadController],
  providers: [CustomerLeadService],
  // Online Sale assigns through the same update as the customer page (2026-11-27)
  exports: [CustomerLeadService],
})
export class CustomerLeadModule {}
