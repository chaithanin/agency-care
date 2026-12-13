import 'reflect-metadata';
import { DashboardService } from '../../src/dashboard/dashboard.service';

/**
 * Dashboard -> New Customers Registered: the server sends where each customer came from (owner,
 * 2026-12-12: "add icon ... this leads coming from, from facebook leads, whatsapp or instegram ads").
 *
 * The list sent only the words "Online · Facebook"; the system that brought the lead in
 * (`dataSource`) and Zoho's Lead_Source text (`source`) were never read. Now both are, and sent beside
 * the fields `type` is made from, so the page can draw the icon (test/web/lead-source.spec.ts).
 * `type` itself is unchanged, for a page still open from before.
 */

function spyDb(returns: Record<string, unknown> = {}) {
  const calls: { model: string; args: any }[] = [];
  const model = (name: string) =>
    new Proxy({}, {
      get: (_t, op: string) => (args: any) => {
        calls.push({ model: `${name}.${op}`, args });
        const key = `${name}.${op}`;
        if (key in returns) return Promise.resolve(returns[key]);
        if (op.includes('Many') || op === 'groupBy') return Promise.resolve([]);
        if (op === 'count') return Promise.resolve(0);
        return Promise.resolve(null);
      },
    });
  const db: any = new Proxy({}, { get: (_t, name: string) => model(name) });
  return { db, calls };
}

const lead = (over: Record<string, unknown>) => ({
  id: 'l0', name: 'Someone', leadType: 'online', onlineChannel: null, phone: null, mobile: null, email: null,
  ownerIds: [], reportStatus: null, status: 'active', interestedProjects: [], agencyId: null, agencyName: null,
  dataSource: null, source: null, createdAt: new Date('2026-12-12T03:00:00.000Z'),
  ...over,
});

describe('New Customers Registered: where each customer came from', () => {
  it('reads the importing system and the source text', async () => {
    const { db, calls } = spyDb();
    await new DashboardService(db).newLeadsList('2026-12-12', '2026-12-12');
    const q = calls.find((c) => c.model === 'customerLead.findMany')!.args;
    expect(q.select).toMatchObject({ leadType: true, onlineChannel: true, dataSource: true, source: true });
  });

  it('sends them on every row, beside the unchanged words', async () => {
    const { db } = spyDb({
      'customerLead.findMany': [
        lead({ id: 'z1', onlineChannel: 'facebook', dataSource: 'zoho_import', source: 'Facebook : LOVE it form' }),
        lead({ id: 'm1', onlineChannel: 'instagram', dataSource: 'meta_lead_ads', source: null }),
        lead({ id: 'w1', leadType: 'walk_in', dataSource: 'system' }),
      ],
    });
    const rows: any[] = await new DashboardService(db).newLeadsList('2026-12-12', '2026-12-12');
    expect(rows.map((r) => [r.id, r.type, r.leadType, r.onlineChannel, r.dataSource, r.leadSource])).toEqual([
      ['z1', 'Online · Facebook', 'online', 'facebook', 'zoho_import', 'Facebook : LOVE it form'],
      ['m1', 'Online · Instagram', 'online', 'instagram', 'meta_lead_ads', null],
      ['w1', 'Walk-in', 'walk_in', null, 'system', null],
    ]);
  });

  it('NEGATIVE - a lead without them sends null, never undefined or another lead\'s', async () => {
    const { db } = spyDb({
      'customerLead.findMany': [
        lead({ id: 'a', onlineChannel: 'whatsapp', dataSource: 'meta_whatsapp', source: 'WhatsApp' }),
        { ...lead({ id: 'b' }), dataSource: undefined, source: undefined, onlineChannel: undefined },
      ],
    });
    const [, b]: any[] = await new DashboardService(db).newLeadsList('2026-12-12', '2026-12-12');
    expect({ ch: b.onlineChannel, ds: b.dataSource, src: b.leadSource }).toEqual({ ch: null, ds: null, src: null });
  });
});
