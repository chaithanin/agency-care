import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { NotificationModule } from '../notification/notification.module';
import { RequisitionAdminService } from './admin.service';
import { FulfilmentService } from './fulfilment.service';
import { PaymentsService } from './payments.service';
import { AgencyPortalGuard, PortalController } from './portal.controller';
import { PortalService } from './portal.service';
import { RequisitionReportService } from './reports.service';
import { RequisitionRepo } from './requisition.repo';
import { RequisitionAdminController, RequisitionReportController, StaffRequisitionController } from './staff.controller';
import { StaffRequisitionService } from './staff.service';

/**
 * Marketing Materials Requisition, flow 2 (phases P3 onward). Off until its switches are set; see
 * docs/materials-requisition-design.md in the Booking repository and the README beside this file.
 *
 * The agency's API answers 404 until AGENCY_PORTAL_ENABLED is set. The staff API and the administrator API
 * have nothing to show until the P1 migration has run (their queries need its tables).
 */
@Module({
  imports: [InventoryModule, NotificationModule],
  controllers: [PortalController, StaffRequisitionController, RequisitionAdminController, RequisitionReportController],
  providers: [RequisitionRepo, PortalService, StaffRequisitionService, FulfilmentService, PaymentsService, RequisitionAdminService, RequisitionReportService, AgencyPortalGuard],
  exports: [RequisitionRepo, StaffRequisitionService],
})
export class MaterialRequisitionModule {}
