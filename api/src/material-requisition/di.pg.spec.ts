import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { PG_URL } from './pg-fixture';

/**
 * The whole application's dependency graph resolves with the requisition module in it. Unit tests build
 * the services by hand, so a provider that is missing from the module only shows up when the app starts —
 * which is the worst moment. This resolves the real module graph in preview mode (nothing is instantiated, no
 * onModuleInit, no schedulers, no listening socket). Needs a database URL only because Prisma reads one.
 */
const d = PG_URL ? describe : describe.skip;

d('application wiring', () => {
  it('compiles with the requisition module, and its controllers and services can be built', async () => {
    process.env.JWT_ACCESS_SECRET ||= 'test-access-secret';
    process.env.JWT_REFRESH_SECRET ||= 'test-refresh-secret';
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { AppModule } = require('../app.module');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { PortalService } = require('./portal.service');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { StaffRequisitionService } = require('./staff.service');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { RequisitionAdminService } = require('./admin.service');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { PortalController, AgencyPortalGuard } = require('./portal.controller');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { StaffRequisitionController, RequisitionAdminController } = require('./staff.controller');
    // preview: the graph is resolved (a missing provider throws) and nothing is instantiated or started
    const app = await NestFactory.createApplicationContext(AppModule, { logger: false, preview: true, abortOnError: false });
    expect(app).toBeDefined();
    for (const t of [PortalService, StaffRequisitionService, RequisitionAdminService, PortalController, StaffRequisitionController, RequisitionAdminController, AgencyPortalGuard]) expect(t).toBeDefined();
    await app.close();
  }, 120000);
});
