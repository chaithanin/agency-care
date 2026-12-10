import { Module } from '@nestjs/common';
import { PortalController } from './portal.controller';
import { AgencyPortalGuard } from './portal.controller';
import { PortalService } from './portal.service';
import { RequisitionRepo } from './requisition.repo';

/**
 * Marketing Materials Requisition, flow 2 (phases P3 onward). Off until its switches are set; see
 * docs/materials-requisition-design.md in the Booking repository and the README beside this file.
 */
@Module({
  controllers: [PortalController],
  providers: [RequisitionRepo, PortalService, AgencyPortalGuard],
  exports: [RequisitionRepo],
})
export class MaterialRequisitionModule {}
