import { Module } from '@nestjs/common';
import { AgencyRequestsController } from './agency-requests.controller';
import { AgencyRequestsService } from './agency-requests.service';
import { AgencyRequestTypesService } from './agency-request-types.service';

/**
 * Agency Requests and Agency Approvals as one list (2026-12-10), and the request types managers add
 * (2026-12-15). CustomerSightService and AuditService are global.
 */
@Module({
  providers: [AgencyRequestsService, AgencyRequestTypesService],
  controllers: [AgencyRequestsController],
})
export class AgencyRequestsModule {}
