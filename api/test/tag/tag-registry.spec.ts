import 'reflect-metadata';
import { TagService } from '../../src/tag/tag.service';

/**
 * One vocabulary for the tags leads and deals already carried.
 *
 * `customer_leads.tags` and `bookings.labels` were two unrelated text arrays: the lead form wrote
 * the first through an Autocomplete with `options={[]}`, so it suggested nothing, and the deal cards
 * drew the second with five hard-coded colours. Nothing held the list, so one tag could exist under
 * several spellings and nobody could see what was already in use.
 *
 * These tests drive the service with a fake Prisma, so they describe what it does rather than how it
 * is written. The two operations worth being careful about are a rename — which has to rewrite the
 * name on the records too, because the records store the name — and a delete, which must not quietly
 * strip a chip off work somebody did.
 */

type Row = { id: string; key: string; label: string; color: string; scope: string; isActive: boolean; sortOrder: number };

function make(opts: {
  tags?: Partial<Row>[];
  leadTags?: string[][];
  dealLabels?: string[][];
} = {}) {
  const tags = new Map<string, Row>();
  for (const t of opts.tags ?? []) {
    const label = t.label ?? 'Tag';
    tags.set(t.id ?? label, {
      id: t.id ?? label,
      key: t.key ?? label.toLowerCase(),
      label,
      color: t.color ?? '#9CA3AF',
      scope: t.scope ?? 'both',
      isActive: t.isActive ?? true,
      sortOrder: t.sortOrder ?? 0,
    });
  }
  const leads = (opts.leadTags ?? []).map((tags2) => [...tags2]);
  const deals = (opts.dealLabels ?? []).map((l) => [...l]);
  const sql: { text: string; params: unknown[] }[] = [];
  const transactions: unknown[][] = [];
  const audits: { action: string; meta: Record<string, unknown> | undefined }[] = [];

  const prisma = {
    tag: {
      findMany: async ({ where }: { where?: { isActive?: boolean } } = {}) => (
        [...tags.values()].filter((t) => where?.isActive === undefined || t.isActive === where.isActive)
      ),
      findUnique: async ({ where }: { where: { id?: string; key?: string } }) => (
        where.id ? tags.get(where.id) ?? null : [...tags.values()].find((t) => t.key === where.key) ?? null
      ),
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const t = tags.get(where.id);
        if (!t) throw new Error('not found');
        return t;
      },
      create: async ({ data }: { data: Partial<Row> }) => {
        if ([...tags.values()].some((t) => t.key === data.key)) throw new Error('unique violation');
        const row: Row = {
          id: data.id ?? `id_${data.key}`,
          key: data.key!, label: data.label!, color: data.color ?? '#9CA3AF',
          scope: data.scope ?? 'both', isActive: true, sortOrder: data.sortOrder ?? 0,
        };
        tags.set(row.id, row);
        return row;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        const row = { ...tags.get(where.id)!, ...data };
        tags.set(where.id, row);
        return { op: 'tag.update', id: where.id };
      },
      delete: async ({ where }: { where: { id: string } }) => {
        tags.delete(where.id);
        return { op: 'tag.delete', id: where.id };
      },
    },
    customerLead: {
      count: async ({ where }: { where: { tags: { has: string } } }) => (
        leads.filter((t) => t.includes(where.tags.has)).length
      ),
    },
    booking: {
      count: async ({ where }: { where: { labels: { has: string } } }) => (
        deals.filter((l) => l.includes(where.labels.has)).length
      ),
    },
    $queryRawUnsafe: async (text: string) => {
      const source = text.includes('customer_leads') ? leads : deals;
      const by = new Map<string, number>();
      for (const arr of source) for (const name of arr) by.set(name, (by.get(name) ?? 0) + 1);
      return [...by].map(([name, n]) => ({ name, n }));
    },
    $executeRawUnsafe: async (text: string, ...params: unknown[]) => {
      sql.push({ text, params });
      const source = text.includes('customer_leads') ? leads : deals;
      if (text.includes('array_replace')) {
        const [from, to] = params as [string, string];
        for (const arr of source) {
          for (let i = 0; i < arr.length; i++) if (arr[i] === from) arr[i] = to;
        }
      } else if (text.includes('array_remove')) {
        const [name] = params as [string];
        for (const arr of source) {
          let i = arr.indexOf(name);
          while (i >= 0) { arr.splice(i, 1); i = arr.indexOf(name); }
        }
      }
      return { op: text.includes('array_replace') ? 'rename' : 'remove', table: text.includes('customer_leads') ? 'leads' : 'deals' };
    },
    $transaction: async (ops: Promise<unknown>[]) => {
      const done = await Promise.all(ops);
      transactions.push(done);
      return done;
    },
  };

  const audit = {
    log: async (_u: string | undefined, action: string, _e: string, _id: string | undefined, meta?: Record<string, unknown>) => {
      audits.push({ action, meta });
    },
  };

  const service = new TagService(prisma as never, audit as never);
  return { service, tags, leads, deals, sql, transactions, audits };
}

describe('the list of tags', () => {
  it('says how many leads and deals carry each', async () => {
    const { service } = make({
      tags: [{ label: 'VIP' }],
      leadTags: [['VIP'], ['VIP'], ['Other']],
      dealLabels: [['VIP']],
    });
    const [vip] = await service.list();
    expect(vip).toMatchObject({ label: 'VIP', leadCount: 2, dealCount: 1 });
  });

  it('adds up two spellings of the same tag', async () => {
    // the records were written before the registry existed, so both spellings are really there
    const { service } = make({ tags: [{ label: 'Walk-in', key: 'walk-in' }], leadTags: [['Walk-in'], ['walk-in'], [' WALK-IN ']] });
    const [tag] = await service.list();
    expect(tag.leadCount).toBe(3);
  });

  it('hides a deactivated tag unless asked for everything', async () => {
    const { service } = make({ tags: [{ label: 'Old', isActive: false }, { label: 'VIP' }] });
    expect((await service.list()).map((t) => t.label)).toEqual(['VIP']);
    expect((await service.list({ includeInactive: true })).map((t) => t.label).sort()).toEqual(['Old', 'VIP']);
  });

  it('narrows to the tags a kind of record may carry', async () => {
    const { service } = make({ tags: [{ label: 'FQ', scope: 'deal' }, { label: 'VIP', scope: 'both' }, { label: 'Hot', scope: 'lead' }] });
    expect((await service.list({ scope: 'lead' })).map((t) => t.label).sort()).toEqual(['Hot', 'VIP']);
    expect((await service.list({ scope: 'deal' })).map((t) => t.label).sort()).toEqual(['FQ', 'VIP']);
  });
});

describe('names already in use but not in the list', () => {
  it('finds them, with how many records carry each', async () => {
    const { service } = make({ tags: [{ label: 'VIP' }], leadTags: [['VIP', 'Hot lead'], ['Hot lead']] });
    expect(await service.orphans()).toEqual([{ label: 'Hot lead', kind: 'lead', count: 2 }]);
  });

  it('adopts one used on both kinds as a single tag offered on both', async () => {
    const { service, tags } = make({ leadTags: [['Referral']], dealLabels: [['Referral']] });
    expect(await service.adoptOrphans('u1')).toEqual({ adopted: 1 });
    const added = [...tags.values()].filter((t) => t.key === 'referral');
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ label: 'Referral', scope: 'both' });
  });

  it('adopts a lead-only name as a lead tag', async () => {
    const { service, tags } = make({ leadTags: [['Hot lead']] });
    await service.adoptOrphans();
    expect([...tags.values()][0]).toMatchObject({ label: 'Hot lead', scope: 'lead' });
  });

  it('adopts nothing twice', async () => {
    const { service } = make({ tags: [{ label: 'VIP' }], leadTags: [['VIP']] });
    expect(await service.adoptOrphans()).toEqual({ adopted: 0 });
  });

  it('skips a name that could not be a tag, rather than failing the whole run', async () => {
    const { service, tags } = make({ leadTags: [['VIP, Investor'], ['Hot lead']] });
    const r = await service.adoptOrphans();
    expect(r.adopted).toBe(1);
    expect([...tags.values()].map((t) => t.label)).toEqual(['Hot lead']);
  });
});

describe('adding a tag', () => {
  it('refuses one that already exists in another capitalisation', async () => {
    const { service } = make({ tags: [{ label: 'Walk-in', key: 'walk-in' }] });
    await expect(service.create({ label: ' WALK-IN ' })).rejects.toThrow(/already exists/i);
  });

  it('refuses a name that is not allowed, without touching the table', async () => {
    const { service, tags } = make();
    await expect(service.create({ label: 'VIP, Investor' })).rejects.toThrow(/comma/i);
    expect(tags.size).toBe(0);
  });

  it('records who added it', async () => {
    const { service, audits } = make();
    await service.create({ label: 'VIP' }, 'u1');
    expect(audits).toContainEqual(expect.objectContaining({ action: 'create' }));
  });
});

describe('renaming a tag', () => {
  it('rewrites the name on every lead and deal that carries it', async () => {
    // the records store the name, so renaming only the definition would leave two tags where there
    // was one: the old spelling on the records and the new one in the picker
    const { service, leads, deals } = make({
      tags: [{ id: 't1', label: 'Walkin', key: 'walkin' }],
      leadTags: [['Walkin', 'VIP']],
      dealLabels: [['Walkin']],
    });
    await service.update('t1', { label: 'Walk-in' }, 'u1');
    expect(leads[0]).toEqual(['Walk-in', 'VIP']);
    expect(deals[0]).toEqual(['Walk-in']);
  });

  it('changes the definition and both record tables in one transaction', async () => {
    const { service, transactions } = make({ tags: [{ id: 't1', label: 'Walkin', key: 'walkin' }], leadTags: [['Walkin']] });
    await service.update('t1', { label: 'Walk-in' });
    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toHaveLength(3);
  });

  it('leaves the records alone when only the colour changes', async () => {
    const { service, sql, tags } = make({ tags: [{ id: 't1', label: 'VIP', key: 'vip' }], leadTags: [['VIP']] });
    await service.update('t1', { color: '#D81B60' });
    expect(sql).toEqual([]);
    expect(tags.get('t1')).toMatchObject({ color: '#D81B60', label: 'VIP' });
  });

  it('refuses a rename onto a name that already exists', async () => {
    const { service } = make({ tags: [{ id: 't1', label: 'Walkin', key: 'walkin' }, { id: 't2', label: 'Walk-in', key: 'walk-in' }] });
    await expect(service.update('t1', { label: 'walk-in' })).rejects.toThrow(/already exists/i);
  });

  it('can switch a tag off without renaming anything', async () => {
    const { service, tags, sql } = make({ tags: [{ id: 't1', label: 'VIP', key: 'vip' }] });
    await service.update('t1', { isActive: false });
    expect(tags.get('t1')!.isActive).toBe(false);
    expect(sql).toEqual([]);
  });

  it('says in the audit entry that records were rewritten', async () => {
    const { service, audits } = make({ tags: [{ id: 't1', label: 'Walkin', key: 'walkin' }] });
    await service.update('t1', { label: 'Walk-in' }, 'u1');
    expect(audits.find((a) => a.action === 'update')?.meta).toMatchObject({ renamedOnRecords: true });
  });
});

describe('deleting a tag', () => {
  it('refuses while records still carry it, and says how many', async () => {
    // deleting it would take a chip off work somebody did, so it has to be asked for explicitly
    const { service, tags } = make({
      tags: [{ id: 't1', label: 'VIP', key: 'vip' }],
      leadTags: [['VIP'], ['VIP']],
      dealLabels: [['VIP']],
    });
    await expect(service.remove('t1')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'TAG_IN_USE', leads: 2, deals: 1 }),
    });
    expect(tags.has('t1')).toBe(true);
  });

  it('deletes it and takes it off the records when that is what was asked for', async () => {
    const { service, tags, leads, deals } = make({
      tags: [{ id: 't1', label: 'VIP', key: 'vip' }],
      leadTags: [['VIP', 'Hot']],
      dealLabels: [['VIP']],
    });
    expect(await service.remove('t1', { force: true })).toEqual({ removedFrom: { leads: 1, deals: 1 } });
    expect(tags.has('t1')).toBe(false);
    expect(leads[0]).toEqual(['Hot']);
    expect(deals[0]).toEqual([]);
  });

  it('deletes an unused tag without asking', async () => {
    const { service, tags, sql } = make({ tags: [{ id: 't1', label: 'Unused', key: 'unused' }] });
    expect(await service.remove('t1')).toEqual({ removedFrom: { leads: 0, deals: 0 } });
    expect(tags.has('t1')).toBe(false);
    expect(sql).toEqual([]);
  });
});

describe('what the rest of the app asks for', () => {
  it('folds what is about to be stored to the canonical spellings', async () => {
    const { service } = make({ tags: [{ label: 'Walk-in', key: 'walk-in' }] });
    expect(await service.canonicaliseFor('lead', [' walk-in ', 'WALK-IN'])).toEqual(['Walk-in']);
  });

  it('will not canonicalise a deal-only tag onto a lead', async () => {
    const { service } = make({ tags: [{ label: 'FQ', key: 'fq', scope: 'deal' }] });
    // kept as typed rather than dropped, but not treated as the known deal tag
    expect(await service.canonicaliseFor('lead', ['fq'])).toEqual(['fq']);
    expect(await service.canonicaliseFor('deal', ['fq'])).toEqual(['FQ']);
  });

  it('resolves a search term to the tag names a record could hold', async () => {
    const { service } = make({ tags: [{ label: 'Facebook', key: 'facebook' }, { label: 'VIP', key: 'vip' }] });
    expect(await service.searchLabels('face')).toEqual(['Facebook']);
  });

  it('does not offer a deal tag as a lead search match', async () => {
    const { service } = make({ tags: [{ label: 'FQ', key: 'fq', scope: 'deal' }] });
    expect(await service.searchLabels('fq', 'lead')).toEqual([]);
    expect(await service.searchLabels('fq', 'deal')).toEqual(['FQ']);
  });
});
