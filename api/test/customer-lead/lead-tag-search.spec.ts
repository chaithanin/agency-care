import 'reflect-metadata';
import { CustomerLeadService } from '../../src/customer-lead/customer-lead.service';

/**
 * Searching leads by tag, across every page.
 *
 * The lead list already searched name, email, phone, mobile, agency name and "interested in" —
 * server-side, so a match on page nine was found — but never a tag, even though the rows carried
 * them and the filter could already select by them. Typing "Online" in the search box found only
 * leads with the word in their name.
 *
 * This drives `list()` with a fake Prisma and reads back the `where` handed to `findMany`, because
 * the query that reaches the database is the thing that spans pages.
 */

function make(opts: { tagLabels?: string[]; withRegistry?: boolean } = {}) {
  const queries: Record<string, unknown>[] = [];
  const prisma = {
    customerLead: {
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        queries.push(where);
        return [];
      },
    },
    employee: { findMany: async () => [] },
    agency: { findMany: async () => [] },
    customerRecord: { groupBy: async () => [] },
  };
  const tags = {
    searchLabels: async (term: string) => (
      (opts.tagLabels ?? []).filter((l) => l.toLowerCase().includes(term.toLowerCase()))
    ),
    canonicaliseFor: async (_k: string, v: unknown) => (Array.isArray(v) ? v.map(String) : []),
  };
  const service = new CustomerLeadService(
    prisma as never, {} as never, { log: async () => {} } as never, {} as never, { emit: () => {} } as never,
    opts.withRegistry === false ? undefined : (tags as never),
  );
  return { service, queries };
}

const orOf = (w: Record<string, unknown>) => (w.OR ?? []) as Record<string, unknown>[];

describe('searching leads by tag', () => {
  it('a term that names a tag matches the leads carrying it', async () => {
    const { service, queries } = make({ tagLabels: ['Online', 'Facebook'] });
    await service.list({ search: 'online', primaryType: 'lead' });
    expect(orOf(queries[0])).toContainEqual({ tags: { hasSome: ['Online'] } });
  });

  it('matches part of a tag name, so "face" finds Facebook', async () => {
    const { service, queries } = make({ tagLabels: ['Facebook'] });
    await service.list({ search: 'face', primaryType: 'lead' });
    expect(orOf(queries[0])).toContainEqual({ tags: { hasSome: ['Facebook'] } });
  });

  it('and still matches every field it used to', async () => {
    const { service, queries } = make({ tagLabels: ['Online'] });
    await service.list({ search: 'online', primaryType: 'lead' });
    const or = orOf(queries[0]);
    expect(or).toContainEqual({ name: { contains: 'online', mode: 'insensitive' } });
    expect(or).toContainEqual({ agencyName: { contains: 'online', mode: 'insensitive' } });
    expect(or).toContainEqual({ phone: { contains: 'online' } });
  });

  it('adds no tag clause for a term that names no tag', async () => {
    // an empty `hasSome: []` matches nothing, and ORing it in would be harmless but misleading
    const { service, queries } = make({ tagLabels: ['Online'] });
    await service.list({ search: 'somerset', primaryType: 'lead' });
    expect(orOf(queries[0]).some((c) => 'tags' in c)).toBe(false);
  });

  it('is applied in the query, not to the page already loaded', async () => {
    const { service, queries } = make({ tagLabels: ['VIP'] });
    await service.list({ search: 'vip', primaryType: 'lead', page: '3', limit: '25' });
    expect(orOf(queries[0])).toContainEqual({ tags: { hasSome: ['VIP'] } });
  });

  it('works without the tag registry at all, rather than failing the list', async () => {
    const { service, queries } = make({ withRegistry: false });
    await service.list({ search: 'online', primaryType: 'lead' });
    expect(orOf(queries[0]).some((c) => 'tags' in c)).toBe(false);
  });
});

describe('filtering leads by tag', () => {
  it('several selected tags mean OR', async () => {
    const { service, queries } = make();
    await service.list({ tags: 'Online,VIP', primaryType: 'lead' });
    expect(queries[0].tags).toEqual({ hasSome: ['Online', 'VIP'] });
  });

  it('combines with a text search rather than replacing it', async () => {
    const { service, queries } = make({ tagLabels: ['Online'] });
    await service.list({ tags: 'VIP', search: 'somchai', primaryType: 'lead' });
    expect(queries[0].tags).toEqual({ hasSome: ['VIP'] });
    expect(orOf(queries[0])).toContainEqual({ name: { contains: 'somchai', mode: 'insensitive' } });
  });
});
