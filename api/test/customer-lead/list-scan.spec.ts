import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';

/**
 * The customer list counts every customer, not the first 3,000 (2026-11-26: after the Zoho import
 * the list said "truncated" and "unassigned 81" was counted from a cut list).
 */
describe('customer list over 3,000 customers', () => {
  const N = 3500;
  const leads = Array.from({ length: N }, (_, i) => ({
    id: `l${i}`, name: `Lead ${i}`, ownerIds: i % 2 ? ['e1'] : [], ownerName: null, status: 'active', dealStages: [],
    nextFollowUpAt: null, lastContactedAt: null, ongoingAppointments: 0, ongoingDealsClosed: 0,
    quotationStatus: 'none', salesOrderStatus: 'none', createdAt: new Date(2026, 0, 1), updatedAt: new Date(2026, 0, 1 + (i % 300)), agencyId: null,
    email: `l${i}@x.co`, phone: null,
  }));
  const calls: any[] = [];
  const prisma: any = {
    customerLead: {
      findMany: jest.fn(async (args: any) => {
        calls.push(args);
        if (args.where?.id?.in) return leads.filter((l) => args.where.id.in.includes(l.id));
        return leads.slice(0, args.take);
      }),
    },
    employee: { findMany: async () => [{ id: 'e1', name: 'Osman (Online)' }] },
    agency: { findMany: async () => [] },
    customerRecord: { findMany: async () => [], groupBy: async () => [] },
  };
  const svc = new CustomerLeadService(prisma, {} as any, { log: jest.fn() } as any, {} as any, {} as any);

  it('counts all of them, is not truncated, and fetches full rows for one page only', async () => {
    const r: any = await svc.list({ scope: 'company', primaryType: 'lead', limit: '50', page: '1' });
    expect(r.total).toBe(N);
    expect(r.truncated).toBe(false);
    expect(r.counts.all).toBe(N);
    expect(r.counts.unassigned).toBe(N / 2);
    expect(r.items).toHaveLength(50);
    expect(r.items[0].email).toBeDefined(); // a full row
    const scan = calls[0];
    expect(scan.select).toBeDefined(); // the scan is light
    expect(scan.select.email).toBeUndefined();
    const pageFetch = calls.find((c) => c.where?.id?.in);
    expect(pageFetch.where.id.in).toHaveLength(50);
    // the owner name resolved from ownerIds still wins on the page
    expect(r.items.filter((i: any) => i.ownerIds.length).every((i: any) => i.ownerName === 'Osman (Online)')).toBe(true);
  });

  it('an unknown sort falls back to last update instead of sorting on a field the scan does not carry', async () => {
    const r: any = await svc.list({ scope: 'company', primaryType: 'lead', sort: 'email', limit: '5' });
    expect(r.items).toHaveLength(5);
  });
});
