import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { DashboardService } from '../../src/dashboard/dashboard.service';
import { NO_TIER, TIER_ORDER, byTier, tierCounts, tierKeyOf, tierLabel } from '../../../web/src/utils/agencyTier';

/**
 * Dashboard -> "Total Active Agencies" -> the list, filtered by Tier (owner, 2026-12-15: "category"
 * means Tier). The list sent no Tier and the dialog had a text search only.
 *
 * What these tests hold:
 *  - every row of both agency lists carries the agency's Tier, read in the same query as the rest;
 *  - the visibility rule is the one it was: a manager reads every active agency, anybody else the
 *    agencies in their sight (common/customer-sight.ts), and the Tier changes neither;
 *  - the filter's choices and counts, and a filter that keeps exactly the rows of the Tier chosen;
 *  - the dialog draws the filter next to its search.
 */

const AGENCIES = [
  { id: 'ag1', code: 'A001', name: 'Siam Homes', level: 'A', tier: 'gold', zone: 'Pattaya', province: 'Chonburi', status: 'active', lastVisitAt: null },
  { id: 'ag2', code: 'B002', name: 'Thai Legacy', level: 'B', tier: 'platinum', zone: null, province: null, status: 'active', lastVisitAt: null },
  { id: 'ag3', code: 'C003', name: 'Beach Realty', level: 'C', tier: null, zone: null, province: null, status: 'active', lastVisitAt: null },
];
const ASSIGNED = [{ agencyId: 'ag1', agency: AGENCIES[0], employee: { name: 'Phak' } }];

function fakeDb() {
  const asked: { model: string; op: string; args: any }[] = [];
  const answer: Record<string, (args: any) => unknown> = {
    'employee.findMany': () => [{ id: 'e1', name: 'Phak', code: 'S1', position: 'sales', userId: 'u1', teamId: null }],
    // a seller: their own employee record, no team they lead, no deals
    'employee.findFirst': () => ({ id: 'e1', teamId: null, position: 'sales' }),
    'agency.findMany': () => AGENCIES,
    'agencyAssignment.findMany': () => ASSIGNED,
  };
  const db: any = new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, op: string) => (args: any) => {
        asked.push({ model, op, args });
        const f = answer[`${model}.${op}`];
        return Promise.resolve(f ? f(args) : op === 'count' ? 0 : op.endsWith('Many') ? [] : null);
      },
    }),
  });
  return { db, asked };
}

const MANAGER = { id: 'u-m', role: 'manager' } as never;
const SELLER = { id: 'u1', role: 'sales' } as never;

describe('the agency lists send each agency\'s Tier', () => {
  it('Total Active Agencies: every row has its Tier, and one with none says so', async () => {
    const rows = await new DashboardService(fakeDb().db).agencyList('active', undefined, undefined, MANAGER);
    // by name, as before: Beach Realty, Siam Homes, Thai Legacy
    expect(rows.map((r) => [r.id, r.tier])).toEqual([['ag3', null], ['ag1', 'gold'], ['ag2', 'platinum']]);
  });

  it('Total Assigned Agencies too, read with the rest of the row', async () => {
    const { db, asked } = fakeDb();
    const rows = await new DashboardService(db).agencyList('assigned', undefined, undefined, MANAGER);
    expect(rows).toMatchObject([{ id: 'ag1', tier: 'gold', sellers: ['Phak'] }]);
    const sel = asked.find((x) => x.model === 'agencyAssignment' && x.op === 'findMany')!.args.select;
    expect(sel.agency.select).toMatchObject({ tier: true, level: true, name: true });
  });

  it('a manager reads every active agency; a seller only those in their sight, Tier or not', async () => {
    const m = fakeDb();
    await new DashboardService(m.db).agencyList('active', undefined, undefined, MANAGER);
    const mWhere = m.asked.find((x) => x.model === 'agency' && x.op === 'findMany')!.args.where;
    expect(mWhere).toEqual({ status: 'active' });

    const s = fakeDb();
    await new DashboardService(s.db).agencyList('active', undefined, undefined, SELLER);
    const sWhere = s.asked.find((x) => x.model === 'agency' && x.op === 'findMany' && x.args.select?.tier)!.args.where;
    expect(sWhere.AND[0]).toEqual({ status: 'active' });
    // the seller's own agencies: an active assignment to them (no deals, so nothing more)
    expect(JSON.stringify(sWhere.AND[1])).toContain('"employeeId":{"in":["e1"]}');
    expect(JSON.stringify(sWhere)).not.toContain('tier');
  });
});

describe('the Tier filter', () => {
  const rows = [
    { tier: 'gold' }, { tier: 'Gold' }, { tier: 'platinum' }, { tier: null }, { tier: 'vip' }, { tier: 'new' }, { tier: '' },
  ];

  it('the choices: known Tiers in the form\'s order, then any other value, then none; each with its count', () => {
    expect(tierCounts(rows)).toEqual([
      { key: 'platinum', label: 'Platinum', count: 1 },
      { key: 'gold', label: 'Gold', count: 2 },
      { key: 'new', label: 'New', count: 1 },
      { key: 'vip', label: 'Vip', count: 1 },
      { key: NO_TIER, label: 'No tier', count: 2 },
    ]);
    expect(TIER_ORDER).toEqual(['platinum', 'gold', 'silver', 'bronze', 'new']);
  });

  it('a Tier no agency has is not offered', () => {
    expect(tierCounts(rows).map((t) => t.key)).not.toContain('silver');
    expect(tierCounts([])).toEqual([]);
  });

  it('choosing one keeps exactly its rows, and every count is what choosing it shows', () => {
    for (const t of tierCounts(rows)) expect(byTier(rows, t.key)).toHaveLength(t.count);
    expect(byTier(rows, '')).toBe(rows);
    expect(byTier(rows, NO_TIER)).toEqual([{ tier: null }, { tier: '' }]);
    expect(tierKeyOf(' Silver ')).toBe('silver');
    expect(tierLabel(null)).toBe('No tier');
  });
});

describe('the dialog', () => {
  const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  const table = web('components', 'dashboard', 'AgencyTable.tsx');

  it('has the Tier filter beside its search, counted from what the search left', () => {
    const tools = table.slice(table.indexOf('<SearchField'), table.indexOf('<Box sx={{ overflowX'));
    expect(tools).toContain('label="Tier"');
    expect(tools).toMatch(/All tiers \(\{searched\.length\}\)/);
    expect(table).toContain('tierCounts(searched)');
    expect(table).toContain('byTier(searched, tier)');
  });

  it('only where the rows carry a Tier: a seller\'s own agency list has none and shows no filter', () => {
    expect(table).toContain("const hasTier = rows.some((r) => r.tier !== undefined)");
    expect(table).toMatch(/\{hasTier && \(\s*<TextField select/);
  });
});
