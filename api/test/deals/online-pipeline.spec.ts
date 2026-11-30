import { readFileSync } from 'fs';
import { join } from 'path';
import { parsePipeline, pipelineOfSource, pipelineWhere } from '../../src/deals/pipeline.rules';

/**
 * A separate Online Pipeline (owner, 2026-11-30: "we need to have space only for online leads - not
 * together with sales team").
 *
 * The board already labels every card with its source; the split must agree with that label, put
 * every deal on exactly one board, and be applied in the query (before the board's row cap).
 *
 * The where-pieces are checked with a small evaluator that follows SQL's three-valued logic,
 * because the trap here is NULL: `lead_id IN (...)` is NULL for a deal with no lead, and a
 * NOT(...) around it would silently drop every such deal from both boards.
 */
type Deal = { agencyId: string | null; customerSource: string | null; leadId: string | null };
type Tri = boolean | null;
const and3 = (xs: Tri[]): Tri => (xs.some((x) => x === false) ? false : xs.some((x) => x === null) ? null : true);
const or3 = (xs: Tri[]): Tri => (xs.some((x) => x === true) ? true : xs.some((x) => x === null) ? null : false);

function field(v: string | null, cond: any): Tri {
  if (cond === null) return v === null;
  if (typeof cond === 'string') return v === null ? null : v === cond;
  const parts: Tri[] = [];
  if ('not' in cond) parts.push(cond.not === null ? v !== null : v === null ? null : v !== cond.not);
  if ('in' in cond) parts.push(v === null ? null : cond.in.includes(v));
  if ('notIn' in cond) parts.push(v === null ? null : !cond.notIn.includes(v));
  return and3(parts);
}
function evalWhere(w: any, d: Deal): Tri {
  const parts: Tri[] = [];
  for (const [k, v] of Object.entries(w)) {
    if (k === 'OR') parts.push(or3((v as any[]).map((x) => evalWhere(x, d))));
    else if (k === 'AND') parts.push(and3((v as any[]).map((x) => evalWhere(x, d))));
    else parts.push(field((d as any)[k], v));
  }
  return and3(parts);
}
// The board's own rule (deals.service.ts sourceOfDeal), restated for the comparison.
const LEADS: Record<string, string | null> = { 'l-online': 'online', 'l-agency': 'agency', 'l-walk': 'walk_in', 'l-none': null };
const sourceOf = (d: Deal) => {
  if (d.agencyId) return 'agency' as const;
  const raw = d.customerSource || (d.leadId ? LEADS[d.leadId] ?? null : null);
  return raw === 'online' ? 'online' as const : raw === 'agency' ? 'agency' as const : raw === 'walk_in' ? 'walk_in' as const : 'other' as const;
};
const ONLINE_IDS = ['l-online'];

const CASES: Deal[] = [];
for (const agencyId of [null, 'a1'])
  for (const customerSource of [null, '', 'online', 'agency', 'walk_in', 'facebook'])
    for (const leadId of [null, 'l-online', 'l-agency', 'l-walk', 'l-none'])
      CASES.push({ agencyId, customerSource, leadId });

describe('every deal lands on exactly one board, the one its card label says', () => {
  const online = pipelineWhere('online', ONLINE_IDS)!;
  const sales = pipelineWhere('sales', ONLINE_IDS)!;
  it.each(CASES.map((d) => [JSON.stringify(d), d] as const))('%s', (_n, d) => {
    const inOnline = evalWhere(online, d) === true;
    const inSales = evalWhere(sales, d) === true;
    expect(inOnline !== inSales).toBe(true); // exactly one - never both, never neither
    expect(inOnline ? 'online' : 'sales').toBe(pipelineOfSource(sourceOf(d)));
  });
});

describe('the parameter', () => {
  it('only sales and online filter; anything else is the whole board', () => {
    expect(parsePipeline('sales')).toBe('sales');
    expect(parsePipeline('online')).toBe('online');
    expect(parsePipeline(undefined)).toBe('all');
    expect(parsePipeline('ONLINE')).toBe('all');
    expect(pipelineWhere('all', ONLINE_IDS)).toBeNull();
  });
});

const read = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', ...p), 'utf8').replace(/\r\n/g, '\n');
const SERVICE = read('api', 'src', 'deals', 'deals.service.ts');
const CONTROLLER = read('api', 'src', 'deals', 'deals.controller.ts');
const PAGE = read('web', 'src', 'pages', 'DealsPage.tsx');
const APP = read('web', 'src', 'App.tsx');
const LAYOUT = read('web', 'src', 'components', 'Layout.tsx');
const CRM360 = read('web', 'src', 'pages', 'Crm360Page.tsx');

describe('wired end to end', () => {
  it('the board filters in the query, before the cap', () => {
    const at = SERVICE.indexOf('const pipeline = parsePipeline(f.pipeline);');
    const cap = SERVICE.indexOf('take: cappedTake(LIST_CAP.board)');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(cap);
    expect(SERVICE).toMatch(/customerLead\.findMany\(\{ where: \{ leadType: 'online' \}/);
  });
  it('the controller passes it through', () => {
    expect(CONTROLLER).toMatch(/@Query\('pipeline'\) pipeline\?: string/);
  });
  it('Leads asks for the sales board, the Online Pipeline for the online one', () => {
    expect(PAGE).toMatch(/const params: Record<string, string> = \{ pipeline \};/);
    expect(APP).toMatch(/path="\/deals" element=\{<DealsPage key="sales" pipeline="sales" \/>\}/);
    expect(APP).toMatch(/path="\/online-sale\/pipeline" element=\{<OnlineSaleOnly><DealsPage key="online" pipeline="online" \/><\/OnlineSaleOnly>\}/);
  });
  it('the Online Pipeline is in the Online Sale menu', () => {
    expect(LAYOUT).toMatch(/\{ to: '\/online-sale\/pipeline', label: 'Online Pipeline'/);
  });
  it('people who work both boards can switch; CRM 360 still reads every deal', () => {
    expect(PAGE).toMatch(/const seesBoth = seesOnlineSale\(user\);/);
    expect(CRM360).toMatch(/api\.get<Board>\('\/deals\/board'\)/);
  });
});
