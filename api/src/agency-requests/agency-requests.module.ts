import { Module } from '@nestjs/common';
import { AgencyRequestsController } from './agency-requests.controller';
import { AgencyRequestsService } from './agency-requests.service';

/** Agency Requests and Agency Approvals as one list (2026-12-10). CustomerSightService is global. */
@Module({
  providers: [AgencyRequestsService],
  controllers: [AgencyRequestsController],
})
export class AgencyRequestsModule {}
