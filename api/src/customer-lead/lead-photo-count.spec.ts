import { CustomerLeadService } from './customer-lead.service';

// 2026-09-28: the Lead Registration list shows whether photos were uploaded, so the list has to carry
// a Photo Evidence count. It is counted for the rows on the page being shown — never for all of them.

function service(leads: { id: string; name: string }[], grouped: { customerLeadId: string; _count: { _all: number } }[]) {
  const prisma: any = {
    customerLead: {
      findMany: jest.fn().mockResolvedValue(leads.map((l) => ({
        ...l, primaryType: 'lead', status: 'active', ownerIds: [], tags: [],
        createdAt: new Date('2026-09-01'), updatedAt: new Date('2026-09-02'),
      }))),
    },
    employee: { findMany: jest.fn().mockResolvedValue([]) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    booking: { findMany: jest.fn().mockResolvedValue([]) },
    customerRecord: { findMany: jest.fn().mockResolvedValue([]), groupBy: jest.fn().mockResolvedValue(grouped) },
  };
  return { svc: new CustomerLeadService(prisma, {} as never, {} as never, {} as never, {} as never), prisma };
}

describe('Photo Evidence count on the lead list', () => {
  it('each row carries its own count; a customer with none reads 0', async () => {
    const { svc } = service(
      [{ id: 'l1', name: 'Miss Pim' }, { id: 'l2', name: 'Mr. Raj' }],
      [{ customerLeadId: 'l1', _count: { _all: 3 } }],
    );
    const out: any = await svc.list({ primaryType: 'lead' });
    const byId = Object.fromEntries(out.items.map((r: any) => [r.id, r.photoCount]));
    expect(byId).toEqual({ l1: 3, l2: 0 });
  });

  it('only photos are counted, and only for the page being shown', async () => {
    const { svc, prisma } = service([{ id: 'l1', name: 'A' }], []);
    await svc.list({ primaryType: 'lead', page: '1', limit: '1' });
    expect(prisma.customerRecord.groupBy).toHaveBeenCalledWith(expect.objectContaining({
      by: ['customerLeadId'],
      where: { customerLeadId: { in: ['l1'] }, kind: 'photo' },
    }));
  });

  it('a page with nothing on it asks the database nothing', async () => {
    const { svc, prisma } = service([], []);
    const out: any = await svc.list({ primaryType: 'lead' });
    expect(out.items).toEqual([]);
    expect(prisma.customerRecord.groupBy).not.toHaveBeenCalled();
  });

  it('the list still works if the count cannot be read — every row simply shows none', async () => {
    const { svc, prisma } = service([{ id: 'l1', name: 'A' }], []);
    prisma.customerRecord.groupBy.mockRejectedValue(new Error('db'));
    const out: any = await svc.list({ primaryType: 'lead' });
    expect(out.items[0].photoCount).toBe(0);
  });
});
