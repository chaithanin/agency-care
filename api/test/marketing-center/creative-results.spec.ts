import { CreativeLibraryService, cleanCreative } from '../../src/marketing-center/creative-library.service';
import { CampaignResultsService } from '../../src/marketing-center/campaign-results.service';
import { MetaPublishService } from '../../src/marketing-center/meta-publish.service';

/** Phase 5 (2026-11-27): the creative library and CRM-confirmed results per campaign. */
const mkt = { id: 'k1', role: 'marketing', activeRole: 'marketing', name: 'K' } as any;

describe('creative library', () => {
  function setup() {
    const rows: any[] = [];
    const prisma: any = {
      creativeAsset: {
        create: async ({ data }: any) => { const r = { id: `c${rows.length + 1}`, version: 1, archived: false, updatedAt: new Date(), ...data }; rows.push(r); return r; },
        findUnique: async ({ where }: any) => rows.find((r) => r.id === where.id) ?? null,
        findFirst: async ({ where }: any) => rows.find((r) => r.previousId === where.previousId) ?? null,
        findMany: async () => rows,
        update: async ({ where, data }: any) => Object.assign(rows.find((r) => r.id === where.id), data),
      },
      attachment: { findMany: async () => [{ id: 'f1', entityId: 'c2', name: 'villa.jpg', contentType: 'image/jpeg' }] },
      adDraft: { findMany: async () => [{ id: 'd1', name: 'Dec leads', state: 'approved', spec: { ads: [{ name: 'A', creativeAssetId: 'c1' }, { name: 'B', creativeAssetId: 'c1' }] } }] },
      user: { findMany: async () => [{ id: 'k1', name: 'Kanya' }] },
    };
    const svc = new CreativeLibraryService(prisma, { log: jest.fn() } as any, { get: () => undefined } as any);
    return { svc, rows };
  }

  it('keeps only known kinds and languages, and needs a name', async () => {
    expect(cleanCreative({ name: ' Villa ', kind: 'gif', language: 'xx', tags: ['a', 'a', ' '] })).toMatchObject({ name: 'Villa', kind: 'image', language: null, tags: ['a'] });
    await expect(setup().svc.create(mkt, { name: '' })).rejects.toThrow(/Name/);
    await expect(setup().svc.create({ ...mkt, role: 'sales', activeRole: 'sales' }, { name: 'x' })).rejects.toThrow(/marketing/);
  });

  it('a new version replaces the old in the list; the old stays as history; only the newest gets a new version', async () => {
    const { svc } = setup();
    const { id } = await svc.create(mkt, { name: 'Villa', kind: 'copy', body: 'v1' });
    const v2 = await svc.newVersion(mkt, id, { body: 'v2' });
    await expect(svc.newVersion(mkt, id, { body: 'again' })).rejects.toThrow(/newest/);
    const list = await svc.list({});
    expect(list.creatives.map((c) => [c.id, c.version, c.body])).toEqual([[v2.id, 2, 'v2']]);
    expect((await svc.history(v2.id)).versions.map((v) => v.body)).toEqual(['v2', 'v1']);
  });

  it('shows where each creative is used, once per draft', async () => {
    const { svc } = setup();
    await svc.create(mkt, { name: 'Villa' });
    const list = await svc.list({});
    expect(list.creatives[0].usedIn).toEqual([{ id: 'd1', name: 'Dec leads', state: 'approved' }]);
  });

  it('the AI helper refuses when it is not configured, and never saves', async () => {
    const { svc, rows } = setup();
    await expect(svc.suggest(mkt, { action: 'rewrite', text: 'Pool villa' })).rejects.toThrow(/not configured/);
    expect(rows).toHaveLength(0);
  });
});

describe('campaign results', () => {
  it('Meta figures and CRM rows side by side; outcomes only after the lead arrived; unattributed kept apart', async () => {
    const at = (d: string) => new Date(`${d}T10:00:00+07:00`);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
    const prisma: any = {
      metaAdInsight: { groupBy: async () => [{ campaignId: 'C1', campaign: 'Harmonia', account: 'GTG', _sum: { spend: 10000, leads: 20 } }] },
      metaLeadEvent: { findMany: async () => [
        { campaignId: 'C1', customerLeadId: 'p1', leadCreatedAt: at(today) },
        { campaignId: 'C1', customerLeadId: 'p2', leadCreatedAt: at(today) },
        { campaignId: 'C1', customerLeadId: 'p1', leadCreatedAt: at(today) }, // the same person twice
      ] },
      metaAdObject: { findMany: async () => [{ metaId: 'C1', name: 'Harmonia Dec', account: 'GTG' }] },
      appointment: { findMany: async ({ where }: any) => (where.leadId.in.includes('p1') ? [{ leadId: 'p1', apptDate: at(today) }] : []) },
      officeVisit: { findMany: async ({ where }: any) => (where.leadId.in.includes('u1') ? [{ leadId: 'u1', visitAt: at(today) }] : []) },
      booking: { findMany: async ({ where }: any) => (where.leadId.in.includes('p1')
        ? [{ leadId: 'p1', status: 'completed', createdAt: at(today), sellingPrice: 5_000_000 }, { leadId: 'p2', status: 'holding_reservation', createdAt: new Date('2020-01-01'), sellingPrice: 1 }]
        : []) },
      customerLead: { findMany: async () => [{ id: 'p1', createdAt: at(today) }, { id: 'u1', createdAt: at(today) }] },
    };
    const r = await new CampaignResultsService(prisma).results('30');
    expect(r.campaigns).toHaveLength(1);
    expect(r.campaigns[0]).toMatchObject({
      name: 'Harmonia Dec', spend: 10000, metaLeads: 20, arrived: 2, viewings: 1, reservations: 1, sales: 1, revenue: 5_000_000,
      costPerArrived: 5000, roas: 500,
    });
    // p2's deal is older than their lead: not this campaign's outcome
    expect(r.unattributed).toMatchObject({ arrived: 1, viewings: 1, reservations: 0 });
  });
});

describe('an ad image from the library', () => {
  it('is accepted only from the creative the ad names', async () => {
    const prisma: any = {
      attachment: { findUnique: async ({ where }: any) => ({ id: where.id, entity: 'creative_asset', entityId: 'cr1', path: 'p', name: 'v.jpg', contentType: 'image/jpeg' }) },
    };
    const svc = new MetaPublishService(prisma, {} as any, { getPrivate: async () => ({ buffer: Buffer.from('x') }) } as any, {} as any, {} as any);
    await expect((svc as any).imageBytes('d1', 'f9', 'cr1')).resolves.toMatchObject({ name: 'v.jpg' });
    await expect((svc as any).imageBytes('d1', 'f9', 'cr2')).rejects.toThrow(/not a file/);
    await expect((svc as any).imageBytes('d1', 'f9', null)).rejects.toThrow(/not a file/);
  });
});
