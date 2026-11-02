import { AgencyMatrixService } from './agency-matrix.service';

// Gallery appointments must never touch the Agency Matrix — neither the ticks written when an
// appointment changes, nor the cells the Matrix shows from the appointments table.

function make() {
  const prisma: any = {
    employee: { findFirst: jest.fn().mockResolvedValue({ id: 'e1' }), findUnique: jest.fn() },
    agencyActivityMark: { findMany: jest.fn().mockResolvedValue([]), upsert: jest.fn(), deleteMany: jest.fn() },
    visitPlan: { updateMany: jest.fn() },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  };
  const svc = new AgencyMatrixService(prisma, {} as never, { emitChange: jest.fn() } as never, {} as never);
  return { svc, prisma };
}

const appt = { id: 'a1', agencyId: 'ag1', apptDate: new Date('2026-09-22T00:00:00Z'), apptType: 'showroom', status: 'pending', saleId: 'u1', createdById: 'u1' };

describe('Agency Matrix and gallery appointments', () => {
  it('an old-form appointment still ticks the Matrix', async () => {
    const { svc, prisma } = make();
    await svc.syncFromAppointment('u1', appt, 'create');
    expect(prisma.agencyActivityMark.upsert).toHaveBeenCalled();
  });

  it('a gallery appointment writes nothing — even with an agency on it', async () => {
    const { svc, prisma } = make();
    await svc.syncFromAppointment('u1', { ...appt, meetingMode: 'marina_office' }, 'create');
    expect(prisma.employee.findFirst).not.toHaveBeenCalled();
    expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled();
  });

  it('a Direct Customer appointment (no agency) writes nothing', async () => {
    const { svc, prisma } = make();
    await svc.syncFromAppointment('u1', { ...appt, agencyId: null }, 'status');
    expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled();
  });
});
