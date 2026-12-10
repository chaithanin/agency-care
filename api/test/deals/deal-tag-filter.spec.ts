import 'reflect-metadata';
import { DealsService } from '../../src/deals/deals.service';

/**
 * Filtering and searching deals by tag, across every page.
 *
 * The board's tag filter was single-select (`labels: { has }` from one `?label=` parameter) and the
 * search looked at customer name, deal name, booking number, phone and project — never a tag. So
 * "show me everything tagged Online or Facebook" was two separate searches, and typing a tag name
 * in the search box found nothing.
 *
 * These drive `board()` with a fake Prisma and read back the `where` it hands to `findMany`, because
 * what matters is the query that reaches the database: a filter applied in the browser would only
 * ever cover the page already loaded.
 */

function make(opts: { tagLabels?: string[] } = {}) {
  const queries: Record<string, unknown>[] = [];
  const prisma = {
    dealStage: { findMany: async () => [{ key: 'open', label: 'Open', color: '#888', sortOrder: 1, isActive: true }] },
    dealsSetting: { findUnique: async () => null },
    booking: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        queries.push(where);
        return [];
      },
    },
    customerLead: { findMany: async () => [] },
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
  return { service, queries, manager };
}

describe('filtering deals by tag', () => {
  it('several selected tags mean OR, not AND', async () => {
    // "anything tagged Online or Facebook" is the question people ask; AND within one tag group
    // returns nothing almost every time, and the spec asks for OR by default
    const { service, queries, manager } = make();
    await service.board(manager, { labels: 'Online,Facebook' });
    expect(queries[0].labels).toEqual({ hasSome: ['Online', 'Facebook'] });
  });

  it('ignores blanks and stray spaces in the selection', async () => {
    const { service, queries, manager } = make();
    await service.board(manager, { labels: ' Online , ,Facebook ' });
    expect(queries[0].labels).toEqual({ hasSome: ['Online', 'Facebook'] });
  });

  it('still honours the older single-value parameter', async () => {
    // saved links, bookmarks and agency-mobile all still send `?label=`
    const { service, queries, manager } = make();
    await service.board(manager, { label: 'VIP' });
    expect(queries[0].labels).toEqual({ has: 'VIP' });
  });

  it('finds the deals with no tag at all, from either parameter', async () => {
    const a = make(); await a.service.board(a.manager, { label: '__none__' });
    expect(a.queries[0].labels).toEqual({ isEmpty: true });
    const b = make(); await b.service.board(b.manager, { labels: '__none__' });
    expect(b.queries[0].labels).toEqual({ isEmpty: true });
  });

  it('does not filter by tag when nothing is selected', async () => {
    const { service, queries, manager } = make();
    await service.board(manager, {});
    expect(queries[0].labels).toBeUndefined();
  });
});

describe('searching deals by tag', () => {
  const and = (w: Record<string, unknown>) => (w.AND ?? []) as { OR?: Record<string, unknown>[] }[];

  it('a term that names a tag matches the deals carrying it', async () => {
    const { service, queries, manager } = make({ tagLabels: ['Online', 'Facebook'] });
    await service.board(manager, { q: 'online' });
    const or = and(queries[0]).find((c) => c.OR)!.OR!;
    expect(or).toContainEqual({ labels: { hasSome: ['Online'] } });
  });

  it('and still matches the fields it always did', async () => {
    const { service, queries, manager } = make({ tagLabels: ['Online'] });
    await service.board(manager, { q: 'online' });
    const or = and(queries[0]).find((c) => c.OR)!.OR!;
    expect(or).toContainEqual({ customerName: { contains: 'online', mode: 'insensitive' } });
    expect(or).toContainEqual({ bookingNo: { contains: 'online', mode: 'insensitive' } });
  });

  it('adds no tag clause for a term that names no tag', async () => {
    // otherwise an empty `hasSome: []` would quietly match nothing and break the whole search
    const { service, queries, manager } = make({ tagLabels: ['Online'] });
    await service.board(manager, { q: 'somerset' });
    const or = and(queries[0]).find((c) => c.OR)!.OR!;
    expect(or.some((c) => 'labels' in c)).toBe(false);
  });

  it('every word must match something — two words are ANDed, each with its own tag matches', async () => {
    const { service, queries, manager } = make({ tagLabels: ['Online', 'VIP'] });
    await service.board(manager, { q: 'online vip' });
    // the search words' clauses; the board's own (the legacy scope, written with its NULL) are not words
    const clauses = and(queries[0]).filter((c) => c.OR && JSON.stringify(c.OR).includes('customerName'));
    expect(clauses).toHaveLength(2);
    expect(clauses[0].OR).toContainEqual({ labels: { hasSome: ['Online'] } });
    expect(clauses[1].OR).toContainEqual({ labels: { hasSome: ['VIP'] } });
  });

  it('works without the tag registry at all, rather than failing the board', async () => {
    const prisma = {
      dealStage: { findMany: async () => [] },
      dealsSetting: { findUnique: async () => null },
      booking: { findMany: async () => [] },
      customerLead: { findMany: async () => [] },
      user: { findMany: async () => [] },
      agency: { findMany: async () => [] },
      task: { findMany: async () => [] },
    };
    const service = new DealsService(
      prisma as never, { log: async () => {} } as never, { emitChange: () => {} } as never,
      {} as never, {} as never,
    );
    await expect(service.board({ id: 'u1', role: 'manager', activeRole: 'manager' } as never, { q: 'online' }))
      .resolves.toBeDefined();
  });
});
