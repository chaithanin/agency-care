import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { SearchModule } from '../search/search.module';
import { AgencyModule } from '../agency/agency.module';
import { CustomerLeadModule } from '../customer-lead/customer-lead.module';
import { ManagementModule } from '../management/management.module';
import { HomeModule } from '../home/home.module';
import { SearchAgentController } from './search-agent.controller';
import { SearchAgentService } from './search-agent.service';

/**
 * The search box's agent. It imports the modules of the pages it reads, for their services - the
 * search box's search, an agency's page, a customer's page, My Task Plan, Home's week - so every
 * answer is what those pages show the person. api/test/search-agent/read-only.spec.ts holds it to
 * reading: it calls only the read methods named there.
 */
@Module({
  imports: [PrismaModule, SearchModule, AgencyModule, CustomerLeadModule, ManagementModule, HomeModule],
  controllers: [SearchAgentController],
  providers: [SearchAgentService],
})
export class SearchAgentModule {}
