import { DashboardService, stripAgencyCode } from './dashboard.service';

// Minimal Prisma fake — only what holdingList / newLeadsList touch.
const makePrisma = () => ({
  employee: { findMany: jest.fn().mockResolvedValue([{ id: 'e1', name: 'Sale A', userId: 'u1', photoUrl: null, user: { photoUrl: 'http://p/a.jpg' } }]) },
  booking: {
    findMany: jest.fn().mockResolvedValue([{
      id: 'b1', bookingNo: 'B-1', dealName: null, customerName: 'Mr X', customerPhone: null, agencyId: 'a1', projectName: 'P', roomType: null,
      unit: '101', building: null, floor: null, sellingPrice: 1000, bookingFee: 1, quotaCategory: null, bookingDate: new Date('2026-12-01'),
      saleId: 'u1', closerId: null, leadId: 'l1', status: 'holding_reservation', subStatus: 'holding', reportStatus: null, nextFollowUpAt: null,
      expireDate: null, paymentDeadlineAt: new Date(Date.now() - 3600_000), objection: null, note: null, source: 'venio', venioDealNo: null,
      dataSource: 'system', importBatchId: null, externalRecordId: null,
    }]),
  },
  agency: { findMany: jest.fn().mockResolvedValue([{ id: 'a1', code: 'C1', name: 'Agency One' }]) },
  user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1', name: 'Sale A', photoUrl: null }]) },
  customerLead: { findMany: jest.fn().mockResolvedValue([{ id: 'l1', name: 'Mr X', phone: null, mobile: '0812345678', email: 'x@e.com', nationality: 'Thai' }]) },
  customerRecord: { findMany: jest.fn().mockResolvedValue([{ customerLeadId: 'l1', kind: 'conversation', data: { note: 'called, wants 2BR', nextStep: 'Follow-up', followUpDate: '2026-12-20' }, createdAt: new Date(), createdById: 'u1', dueDate: null }]) },
  dealStage: { findMany: jest.fn().mockResolvedValue([{ key: 'holding_reservation', label: 'Holding / Reservation' }]) },
});

describe('DashboardService.holdingList', () => {
  it('falls back to the linked lead for phone/email, flags overdue + imported, and masks for non-PII roles', async () => {
    const svc = new DashboardService(makePrisma() as never);
    const [r] = await svc.holdingList(undefined, undefined, { id: 'm', role: 'manager', activeRole: 'manager' } as never);
    expect(r.phone).toBe('0812345678');
    expect(r.email).toBe('x@e.com');
    expect(r.nationality).toBe('Thai');
    expect(r.reportText).toBe('called, wants 2BR');
    expect(r.followUpPlan).toBe('Follow-up');
    expect(r.overdue).toBe(true);
    expect(r.origin).toBe('imported');
    expect(r.agencyId).toBe('a1');
    expect(r.saleEmployeeId).toBe('e1');
    expect(r.salePhoto).toBe('http://p/a.jpg');
    const [m] = await svc.holdingList(undefined, undefined, { id: 's', role: 'sales', activeRole: 'sales' } as never);
    expect(m.phone).toBe('081****678');
    expect(m.email).toBe('x***@e.com');
  });
});

describe('DashboardService.bkkDay (Bangkok day boundaries)', () => {
  const svc = new DashboardService({} as never) as unknown as { bkkDay(at: Date): { d0: Date; tsStart: Date; tsEnd: Date } };
  it('treats 02:00 Bangkok as the new Bangkok day, not yesterday', () => {
    const r = svc.bkkDay(new Date('2026-12-09T19:00:00Z')); // = 10 Dec 02:00 Bangkok
    expect(r.d0.toISOString()).toBe('2026-12-10T00:00:00.000Z');
    expect(r.tsStart.toISOString()).toBe('2026-12-09T17:00:00.000Z'); // 10 Dec 00:00 Bangkok
    expect(r.tsEnd.toISOString()).toBe('2026-12-10T16:59:59.999Z'); // 10 Dec 23:59:59 Bangkok
  });
});

describe('stripAgencyCode', () => {
  it('removes the leading C/L code number only', () => {
    expect(stripAgencyCode('C001408 World Wide Properties')).toBe('World Wide Properties');
    expect(stripAgencyCode('L000126 Real Estate Phangan Iceland Co.,Ltd.(Open Space)')).toBe('Real Estate Phangan Iceland Co.,Ltd.(Open Space)');
    expect(stripAgencyCode('Prime Properties')).toBe('Prime Properties');
    expect(stripAgencyCode(null)).toBe('');
  });
});
