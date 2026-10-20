import 'reflect-metadata';
import { DealsService } from '../../src/deals/deals.service';

/**
 * Nationality as a filter (owner, 2026-10-02).
 *
 * The field has been on the customer since September and could never be searched on, which is one of
 * the audit's "stored but never used as a filter" lines. Nationality lives on CustomerLead and
 * Booking holds only the scalar leadId with no relation, so the filter has to resolve leads first —
 * that two-step is what these tests pin down, because getting it wrong fails quietly by returning
 * everything instead of nothing.
 */
const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as never;

function dealsDb(leads: { id: string; nationality?: string | null }[] = []) {
  const booking = { findMany: jest.fn().mockResolvedValue([]) };
  const customerLead = { findMany: jest.fn().mockResolvedValue(leads) };
  const db: any = {
    dealStage: { findMany: jest.fn().mockResolvedValue([{ key: 'completed' }]) },
    booking,
    customerLead,
    user: { findMany: jest.fn().mockResolvedValue([]) },
    agency: { findMany: jest.fn().mockResolvedValue([]) },
    employee: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
    dealsSetting: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const svc = new DealsService(db, { log: jest.fn() } as never, { emitChange: jest.fn() } as never, {} as never, {} as never);
  return { svc, booking, customerLead };
}
const andOf = (booking: any) => booking.findMany.mock.calls[0][0].where.AND ?? [];

describe('closed deals - filter by nationality', () => {
  it('narrows to the deals whose customer has that nationality', async () => {
    const { svc, booking, customerLead } = dealsDb([{ id: 'l1' }, { id: 'l2' }]);
    await svc.closedDeals(MGR, { nationality: 'Japan' });
    expect(customerLead.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { nationality: { equals: 'Japan', mode: 'insensitive' } } }),
    );
    expect(andOf(booking)).toContainEqual({ leadId: { in: ['l1', 'l2'] } });
  });

  it('matches regardless of how the nationality was typed', async () => {
    // Partly filled in by hand, so "japan" and "Japan" both exist in the data. Whichever spelling
    // the dropdown offers has to find both.
    const { svc, customerLead } = dealsDb([{ id: 'l1' }]);
    await svc.closedDeals(MGR, { nationality: 'japan' });
    const where = customerLead.findMany.mock.calls[0][0].where;
    expect(where.nationality.mode).toBe('insensitive');
    expect(where.nationality.equals).toBe('japan');
  });

  it('a nationality nobody has returns nothing, not everything', async () => {
    // The trap: skipping the clause when no leads match would silently show every closed deal.
    const { svc, booking } = dealsDb([]);
    await svc.closedDeals(MGR, { nationality: 'Narnia' });
    expect(andOf(booking)).toContainEqual({ leadId: { in: [] } });
  });

  it('asking for no nationality does not touch the lead table for filtering', async () => {
    const { svc, booking, customerLead } = dealsDb();
    await svc.closedDeals(MGR, {});
    expect(andOf(booking)).not.toContainEqual(expect.objectContaining({ leadId: expect.anything() }));
    // It is still read to label the rows, but never with a nationality condition.
    for (const call of customerLead.findMany.mock.calls) {
      expect(JSON.stringify(call[0]?.where ?? {})).not.toContain('nationality');
    }
  });

  it('stands beside the other filters rather than replacing them', async () => {
    const { svc, booking } = dealsDb([{ id: 'l9' }]);
    await svc.closedDeals(MGR, { nationality: 'Japan', project: 'Sky' });
    const and = andOf(booking);
    expect(and).toContainEqual({ leadId: { in: ['l9'] } });
    expect(and).toContainEqual({ OR: [{ projectName: 'Sky' }, { interestedProjects: { has: 'Sky' } }] });
  });
});

describe('the nationalities offered in the dropdown', () => {
  const svcWith = (nationalities: (string | null)[]) => {
    const db: any = {
      customerLead: { findMany: jest.fn().mockResolvedValue(nationalities.map((n) => ({ nationality: n }))) },
    };
    return new DealsService(db, { log: jest.fn() } as never, { emitChange: jest.fn() } as never, {} as never, {} as never);
  };

  it('offers each nationality once, however it was typed, sorted', async () => {
    const out = await svcWith(['Japan', 'japan', ' Japan ', 'China', 'Thailand']).nationalitiesInUse();
    expect(out).toEqual(['China', 'Japan', 'Thailand']);
  });

  it('drops blanks and whitespace-only values', async () => {
    const out = await svcWith(['', '   ', null, 'Japan']).nationalitiesInUse();
    expect(out).toEqual(['Japan']);
  });

  it('returns an empty list rather than failing when nothing is recorded', async () => {
    // True of 390 of the 401 customers today, so this is the normal case, not an edge one.
    await expect(svcWith([]).nationalitiesInUse()).resolves.toEqual([]);
  });
});
