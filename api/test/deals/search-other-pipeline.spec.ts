import 'reflect-metadata';
import { DealsService } from '../../src/deals/deals.service';
import { pipelineWhere } from '../../src/deals/pipeline.rules';

/**
 * "Search is not working" (owner, 2026-11-30, a screenshot of Leads searching "ice": every column
 * empty).
 *
 * The search was fine. The one deal matching "ice" was an online lead, and since the Sales team and
 * Online boards were split (#451) it sits on the Online Pipeline - so Leads showed nothing and said
 * nothing. Now, while searching, the board also counts the same search on the OTHER pipeline and
 * the page says where the match is, with a button for whoever can open that board.
 *
 * Driven through `board()` with a fake Prisma, reading back the `where` each query receives.
 */
function make() {
  const finds: any[] = [];
  const counts: any[] = [];
  const prisma = {
    dealStage: { findMany: async () => [{ key: 'open', label: 'Open', color: '#888', sortOrder: 1, isActive: true }] },
    dealsSetting: { findUnique: async () => null },
    booking: {
      findMany: async ({ where }: any) => { finds.push(JSON.parse(JSON.stringify(where))); return []; },
      count: async ({ where }: any) => { counts.push(JSON.parse(JSON.stringify(where))); return 1; },
    },
    customerLead: { findMany: async () => [{ id: 'lead-online' }] },
    user: { findMany: async () => [] },
    agency: { findMany: async () => [] },
    task: { findMany: async () => [] },
  };
  const tags = { searchLabels: async () => [], canonicaliseFor: async (_k: string, v: unknown) => (Array.isArray(v) ? v : []), list: async () => [] };
  const service = new DealsService(
    prisma as never, { log: async () => {} } as never, { emitChange: () => {} } as never,
    {} as never, {} as never, undefined, tags as never,
  );
  const manager = { id: 'u1', role: 'manager', activeRole: 'manager' } as never;
  return { service, finds, counts, manager };
}

describe('a search on one board says what it found on the other', () => {
  it('Leads (sales) counts the same search on the Online Pipeline', async () => {
    const { service, finds, counts, manager } = make();
    const out: any = await service.board(manager, { q: 'ice', pipeline: 'sales' });
    expect(out.elsewhere).toEqual({ pipeline: 'online', count: 1 });
    expect(counts).toHaveLength(1);
    const [base, other] = counts[0].AND;
    // the other board's piece, not this board's
    expect(other).toEqual(JSON.parse(JSON.stringify(pipelineWhere('online', ['lead-online']))));
    // the same search and filters as the board itself, minus only the board's own pipeline piece
    const boardAnd = finds[0].AND as unknown[];
    expect(boardAnd[boardAnd.length - 1]).toEqual(JSON.parse(JSON.stringify(pipelineWhere('sales', ['lead-online']))));
    expect(base.AND).toEqual(boardAnd.slice(0, -1));
    expect(JSON.stringify(base)).toMatch(/ice/);
  });

  it('the Online Pipeline counts it on Leads', async () => {
    const { service, manager } = make();
    const out: any = await service.board(manager, { q: 'ice', pipeline: 'online' });
    expect(out.elsewhere).toEqual({ pipeline: 'sales', count: 1 });
  });

  it('costs nothing when not searching, on the all-deals board, or under the after-query filter', async () => {
    for (const f of [{ pipeline: 'sales' }, { q: '  ', pipeline: 'sales' }, { q: 'ice' }, { q: 'ice', pipeline: 'sales', missing: 'any' }]) {
      const { service, counts, manager } = make();
      const out: any = await service.board(manager, f as never);
      expect(counts).toHaveLength(0);
      expect(out.elsewhere).toBeUndefined();
    }
  });
});
