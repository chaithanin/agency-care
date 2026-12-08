import { workedWhere } from '../common/activity-progress';
import { AgencyService } from './agency.service';

/**
 * An agency's history with us, totalled (owner, 2026-10-02).
 *
 * Management asked how many units an agency sold, how many customers they brought, how often we
 * visited and how often we called. Every one of those was listed somewhere and never added up.
 * What matters most here is that a held or cancelled unit is never counted as a sale.
 */
const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as never;

const WON = [
  { unitCount: 2, sellingPrice: 5_000_000, discount: 200_000, projectName: 'Sky' },
  { unitCount: 1, sellingPrice: 3_000_000, discount: 0, projectName: 'Sea' },
  { unitCount: 1, sellingPrice: 1_000_000, discount: 0, projectName: 'Sky' }, // same project twice
];

function db(over: Record<string, unknown> = {}) {
  return {
    dealStage: { findMany: jest.fn().mockResolvedValue([{ key: 'completed' }]) },
    visitPlan: { count: jest.fn().mockResolvedValue(7) },
    // "They visited us" (2026-11-18) = office visits + attended appointments with no office visit:
    // 2 office visits + 1 old-form appointment checked in without one = 3.
    officeVisit: {
      count: jest.fn().mockResolvedValue(2),
      findMany: jest.fn().mockResolvedValue([]),
    },
    appointment: { findMany: jest.fn().mockResolvedValue([{ id: 'appt-legacy' }]) },
    booking: { findMany: jest.fn().mockResolvedValue(WON) },
    customerLead: { count: jest.fn().mockResolvedValue(12) },
    auditLog: { count: jest.fn().mockResolvedValue(9) },
    // real phone calls linked to the agency by number (2026-11-18) - none in this fixture
    callHistory: { count: jest.fn().mockResolvedValue(0) },
    agencyCommission: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 180_000 } }) },
    agency: { findUnique: jest.fn().mockResolvedValue({ agreementStartDate: new Date('2026-01-01'), agreementExpiry: new Date('2026-12-31') }) },
    ...over,
  } as never;
}

const make = (d: unknown) => {
  const svc = new AgencyService(d as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
  (svc as unknown as { assertAgencyAccess: () => Promise<void> }).assertAgencyAccess = async () => undefined;
  return svc;
};

describe('an agency’s history, totalled', () => {
  it('adds up units, value and the projects they sold', async () => {
    const r: any = await make(db()).relationship(MGR, 'ag1');
    expect(r.unitsSold).toBe(4);                  // 2 + 1 + 1
    expect(r.salesValue).toBe(8_800_000);         // (5m − 200k) + 3m + 1m
    expect(r.dealsWon).toBe(3);
    expect(r.projects).toEqual(['Sky', 'Sea']);   // each project once
  });

  it('counts only WON deals — a held or cancelled unit is not a sale', async () => {
    const d: any = db();
    await make(d).relationship(MGR, 'ag1');
    const where = d.booking.findMany.mock.calls[0][0].where;
    expect(where.status).toEqual({ in: ['completed'] });
    expect(where.deletedAt).toBeNull();
  });

  it('with no won stage configured it reports no sales rather than guessing', async () => {
    const d: any = db({ dealStage: { findMany: jest.fn().mockResolvedValue([]) } });
    const r: any = await make(d).relationship(MGR, 'ag1');
    expect(r.unitsSold).toBe(0);
    expect(r.salesValue).toBe(0);
    expect(d.booking.findMany).not.toHaveBeenCalled();
  });

  it('counts completed visits, their visits to us, customers and commission', async () => {
    const d: any = db();
    const r: any = await make(d).relationship(MGR, 'ag1');
    expect(r.visitsWeMade).toBe(7);
    // a plan is not a visit: it has to be made (done, reported, checked in or recorded)
    expect(d.visitPlan.count.mock.calls[0][0].where.AND[0]).toEqual(workedWhere());
    expect(r.theyVisitedUs).toBe(3);
    expect(r.customersBrought).toBe(12);
    expect(r.commissionTotal).toBe(180_000);
  });

  it('“calls” counts the chats actually recorded, not phone calls the system never sees', async () => {
    const d: any = db();
    const r: any = await make(d).relationship(MGR, 'ag1');
    expect(r.calls).toBe(9);
    expect(d.auditLog.count.mock.calls[0][0].where).toMatchObject({ entity: 'agency', action: 'communication' });
  });

  it('a missing commission total reads as zero, never as a blank', async () => {
    const d: any = db({ agencyCommission: { aggregate: jest.fn().mockResolvedValue({ _sum: { amount: null } }) } });
    const r: any = await make(d).relationship(MGR, 'ag1');
    expect(r.commissionTotal).toBe(0);
  });

  it('access is checked before anything is counted', async () => {
    const d: any = db();
    const svc = new AgencyService(d, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    const guard = jest.fn().mockRejectedValue(new Error('not your agency'));
    (svc as unknown as { assertAgencyAccess: unknown }).assertAgencyAccess = guard;
    await expect(svc.relationship(MGR, 'ag1')).rejects.toThrow('not your agency');
    expect(d.booking.findMany).not.toHaveBeenCalled();
  });
});
