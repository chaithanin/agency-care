import 'reflect-metadata';
import { DealsService } from '../../src/deals/deals.service';

/**
 * Searching a deal by the customer's email and by the unit.
 *
 * The board searched customer name, deal name, booking number, phone and project; Closed Deals
 * searched a narrower three. Neither looked at the unit — so somebody holding "A-1201" could not
 * find its deal — and neither looked at the email, because `bookings` has no email column: the
 * address is on the linked CustomerLead and Booking holds only the scalar `leadId` with no relation
 * to filter through.
 *
 * These read back the `where` handed to `findMany`, because what matters is the query that reaches
 * the database — a filter applied in the browser would only cover the page already loaded.
 */

function make(opts: { leadsByEmail?: Record<string, string[]>; tagLabels?: string[] } = {}) {
  const queries: Record<string, unknown>[] = [];
  const leadLookups: unknown[] = [];
  const prisma = {
    dealStage: {
      findMany: async ({ where }: { where?: { isWon?: boolean; isLost?: boolean } } = {}) => {
        if (where?.isWon) return [{ key: 'completed' }];
        if (where?.isLost) return [{ key: 'cancelled' }];
        return [{ key: 'open', label: 'Open', color: '#888', sortOrder: 1, isActive: true }];
      },
    },
    dealsSetting: { findUnique: async () => null },
    booking: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        queries.push(where);
        return [];
      },
    },
    customerLead: {
      findMany: async (args: { where?: { email?: { contains?: string } } }) => {
        leadLookups.push(args?.where);
        const term = args?.where?.email?.contains;
        if (term === undefined) return [];
        return (opts.leadsByEmail?.[term] ?? []).map((id) => ({ id }));
      },
    },
    employee: { findFirst: async () => null },
    user: { findMany: async () => [] },
    agency: { findMany: async () => [] },
    task: { findMany: async () => [] },
  };
  const tags = {
    searchLabels: async (term: string) => (
      (opts.tagLabels ?? []).filter((l) => l.toLowerCase().includes(term.toLowerCase()))
    ),
    canonicaliseFor: async (_k: string, v: unknown) => (Array.isArray(v) ? v.map(String) : []),
    list: async () => [],
  };
  const service = new DealsService(
    prisma as never, { log: async () => {} } as never, { emitChange: () => {} } as never,
    {} as never, {} as never, undefined, tags as never,
  );
  const manager = { id: 'u1', role: 'manager', activeRole: 'manager' } as never;
  return { service, queries, leadLookups, manager };
}

/**
 * The OR-clause of one search word, from either query shape: the board puts its terms directly in
 * `where.AND`, Closed Deals nests them one level inside its own `AND` member.
 */
const termOr = (w: Record<string, unknown>, i = 0) => {
  type Node = { OR?: Record<string, unknown>[]; AND?: Node[] };
  const flat: Node[] = [];
  const walk = (nodes: Node[]) => {
    for (const n of nodes) {
      if (n.OR) flat.push(n);
      if (n.AND) walk(n.AND);
    }
  };
  walk((w.AND ?? []) as Node[]);
  // the first OR is the visibility clause for a non-manager; search terms carry `customerName`
  const terms = flat.filter((n) => n.OR!.some((c) => 'customerName' in c));
  return terms[i]!.OR!;
};

describe('searching a deal by its unit', () => {
  it('matches the room the deal is for', async () => {
    const { service, queries, manager } = make();
    await service.board(manager, { q: 'a-1201' });
    expect(termOr(queries[0])).toContainEqual({ unit: { contains: 'a-1201', mode: 'insensitive' } });
  });

  it('matches the building and the room type too, which is how people name a unit', async () => {
    const { service, queries, manager } = make();
    await service.board(manager, { q: 'studio' });
    const or = termOr(queries[0]);
    expect(or).toContainEqual({ building: { contains: 'studio', mode: 'insensitive' } });
    expect(or).toContainEqual({ roomType: { contains: 'studio', mode: 'insensitive' } });
  });

  it('is case-insensitive, so "A-1201" and "a-1201" are the same search', async () => {
    const { service, queries, manager } = make();
    await service.board(manager, { q: 'A-1201' });
    expect(termOr(queries[0])).toContainEqual({ unit: { contains: 'a-1201', mode: 'insensitive' } });
  });
});

describe("searching a deal by the customer's email", () => {
  it('finds the deals of the leads whose address matches', async () => {
    // `bookings` has no email column — the matching leads are resolved first
    const { service, queries, manager } = make({ leadsByEmail: { somchai: ['lead-1', 'lead-2'] } });
    await service.board(manager, { q: 'somchai' });
    expect(termOr(queries[0])).toContainEqual({ leadId: { in: ['lead-1', 'lead-2'] } });
  });

  it('adds no clause when no address matches', async () => {
    // an empty `in: []` would match nothing and is never what ORing it in is for
    const { service, queries, manager } = make({ leadsByEmail: {} });
    await service.board(manager, { q: 'somchai' });
    expect(termOr(queries[0]).some((c) => 'leadId' in c)).toBe(false);
  });

  it('does not look up a word shorter than three characters', async () => {
    // one or two letters match most addresses in the table, and every other field is searched for
    // them anyway, so the scan would cost a lookup to add nothing
    const { service, leadLookups, manager } = make({ leadsByEmail: { ab: ['lead-1'] } });
    await service.board(manager, { q: 'ab' });
    expect(leadLookups).toEqual([]);
  });

  it('looks each word up separately, so both words must match something', async () => {
    const { service, queries, manager } = make({
      leadsByEmail: { somchai: ['lead-1'], gmail: ['lead-1', 'lead-9'] },
    });
    await service.board(manager, { q: 'somchai gmail' });
    expect(termOr(queries[0], 0)).toContainEqual({ leadId: { in: ['lead-1'] } });
    expect(termOr(queries[0], 1)).toContainEqual({ leadId: { in: ['lead-1', 'lead-9'] } });
  });

  it('never widens what somebody may see — the clause sits inside the term, under the RBAC AND', async () => {
    const { service, queries } = make({ leadsByEmail: { somchai: ['lead-1'] } });
    const seller = { id: 'u2', role: 'sales', activeRole: 'sales' } as never;
    await service.board(seller, { q: 'somchai' });
    // Since the owner's 2026-12-10 rule the visibility clause is the shared deal sight
    // (deals/deal-sight.ts), and reading that sight first reads the seller's own deals - so the board's
    // query is the last one, not the first.
    const and = (queries[queries.length - 1].AND ?? []) as { OR?: Record<string, unknown>[] }[];
    // the first AND member is the visibility OR; the search terms are separate members
    expect(and[0].OR).toContainEqual({ saleId: { in: ['u2'] } });
    expect(and.length).toBeGreaterThan(1);
  });

  it('survives the lead lookup failing, rather than failing the board', async () => {
    const prisma = {
      dealStage: { findMany: async () => [] },
      dealsSetting: { findUnique: async () => null },
      booking: { findMany: async () => [] },
      customerLead: { findMany: async () => { throw new Error('pool exhausted'); } },
      user: { findMany: async () => [] },
      agency: { findMany: async () => [] },
      task: { findMany: async () => [] },
    };
    const service = new DealsService(
      prisma as never, { log: async () => {} } as never, { emitChange: () => {} } as never,
      {} as never, {} as never,
    );
    await expect(service.board({ id: 'u1', role: 'manager', activeRole: 'manager' } as never, { q: 'somchai' }))
      .resolves.toBeDefined();
  });
});

describe('Closed Deals searches a deal the same way the board does', () => {
  it('by unit, which it could not before', async () => {
    const { service, queries, manager } = make();
    await service.closedDeals(manager, { q: 'a-1201' });
    expect(termOr(queries[0])).toContainEqual({ unit: { contains: 'a-1201', mode: 'insensitive' } });
  });

  it('by email', async () => {
    const { service, queries, manager } = make({ leadsByEmail: { somchai: ['lead-1'] } });
    await service.closedDeals(manager, { q: 'somchai' });
    expect(termOr(queries[0])).toContainEqual({ leadId: { in: ['lead-1'] } });
  });

  it('by tag', async () => {
    const { service, queries, manager } = make({ tagLabels: ['VIP'] });
    await service.closedDeals(manager, { q: 'vip' });
    expect(termOr(queries[0])).toContainEqual({ labels: { hasSome: ['VIP'] } });
  });

  it('and by phone and project, which the board had and it did not', async () => {
    const { service, queries, manager } = make();
    await service.closedDeals(manager, { q: '0812345678' });
    const or = termOr(queries[0]);
    expect(or).toContainEqual({ customerPhone: { contains: '0812345678' } });
    expect(or).toContainEqual({ projectName: { contains: '0812345678', mode: 'insensitive' } });
  });

  it('with the clauses it always had still in place', async () => {
    const { service, queries, manager } = make();
    await service.closedDeals(manager, { q: 'rolf' });
    const or = termOr(queries[0]);
    expect(or).toContainEqual({ dealName: { contains: 'rolf', mode: 'insensitive' } });
    expect(or).toContainEqual({ customerName: { contains: 'rolf', mode: 'insensitive' } });
    expect(or).toContainEqual({ bookingNo: { contains: 'rolf', mode: 'insensitive' } });
  });
});
