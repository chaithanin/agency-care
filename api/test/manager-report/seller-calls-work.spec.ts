import { readFileSync } from 'fs';
import { join } from 'path';
import { callsBySeller, withSellerWork } from '../../src/manager-report/manager-report.rules';

/**
 * Manager Report > Calls, the cards under each seller's face (owner, 2026-12-15, backlog #9): "add rows
 * for we visited agency, agency brought customer, sold and holding, with a filter by category or seller".
 * The figures are counted from the work ledger as the sellers' table counts them, and open the same
 * records (`GET /manager-report/work`).
 */

const API = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

const w = (people: string[], kinds: string[], agencyId: string | null = 'ag1', value: number | null = null) => ({ people, kinds, agencyId, value });
const calls = (employeeId: string, n: number) => ({ employeeId, calls: n, callsMissing: 0, texts: 0, textsMissing: 0, planned: n, log: 0, outbound: 0, missed: 0 });
const all = () => true;

describe('the rule: each seller\'s other work beside the calls', () => {
  it('counts visits, customers agencies brought, rooms sold with their value, and holds', () => {
    const rows = withSellerWork([calls('e1', 3)], ['e1'], [
      w(['e1'], ['visit_agency']),
      w(['e1', 'e2'], ['visit_agency']),
      w(['e1'], ['have_customer']),
      w(['e1'], ['sold'], 'ag1', 1_500_000.5),
      w(['e1'], ['sold'], null, 2_000_000),
      w(['e1'], ['holding']),
      w(['e1'], ['call_agency']), // a call is the calls' business, not counted again
    ], all);
    expect(rows).toEqual([{ ...calls('e1', 3), visits: 2, agencyBrought: 1, sold: 2, soldValue: 3_500_000.5, holding: 1 }]);
  });

  it('NEGATIVE - a customer who came with no agency on the record is not one an agency brought', () => {
    const [r] = withSellerWork([calls('e1', 1)], [], [w(['e1'], ['have_customer'], null), w(['e1'], ['old_customer'])], all);
    expect(r.agencyBrought).toBe(0);
  });

  it('a seller of the report with work and no call is added after the callers, the busiest first', () => {
    const rows = withSellerWork([calls('e1', 3)], ['e1', 'e2', 'e3', 'e4'], [
      w(['e3'], ['visit_agency']), w(['e3'], ['holding']),
      w(['e2'], ['sold'], 'ag1', 100),
    ], all);
    expect(rows.map((r) => r.employeeId)).toEqual(['e1', 'e3', 'e2']); // e4 did nothing: not a card
    expect(rows[1]).toMatchObject({ calls: 0, log: 0, visits: 1, holding: 1 });
  });

  it('NEGATIVE - work is only for whom the reader may see: a colleague out of reach keeps the calls, without work', () => {
    const rows = withSellerWork([calls('e1', 2), calls('other', 1)], ['e1', 'stranger'], [
      w(['e1', 'other'], ['visit_agency']), w(['stranger'], ['sold'], 'ag1', 9),
    ], (id) => id === 'e1');
    expect(rows.map((r) => r.employeeId)).toEqual(['e1', 'other']);
    expect(rows[0].visits).toBe(1);
    expect(rows[1].visits).toBeUndefined();
    expect(rows[1].calls).toBe(1);
  });

  it('CONTROL - the calls are what callsBySeller counted, unchanged', () => {
    const base = callsBySeller({ done: [{ people: ['e1'], reportComplete: true }], texts: [], planned: [] }, []);
    const [r] = withSellerWork(base, [], [], all);
    expect(r).toMatchObject(base[0]);
  });
});

describe('the report and the page', () => {
  it('the report wraps the calls per seller with the same work ledger items as the sellers\' table', () => {
    const svc = API('manager-report', 'manager-report.service.ts');
    expect(svc).toMatch(/bySeller: withSellerWork\(\s*callsBySeller\(/);
    expect(svc).toContain('personIds, work.items, (id) => (one ? id === one.id : !reach || reach.employeeIds.includes(id)),');
  });

  it('the card has the four new lines, each opening the records of its kind for that seller', () => {
    const card = WEB('components', 'manager', 'SellerCalls.tsx');
    for (const label of ['We visited agency', 'Agency brought customer', 'Sold', 'Holding']) expect(card).toContain(`'${label}'`);
    const page = WEB('pages', 'ManagerReportPage.tsx');
    expect(page).toContain("visits: { title: 'We visited agency', kind: 'visit_agency'");
    expect(page).toContain("agencyBrought: { title: 'Agency brought customer', kind: 'have_customer'");
    expect(page).toContain("filter: { from: data.range.from, to: data.range.to, kind: w.kind, employeeId: r.employeeId, ...(list === 'agencyBrought' ? { agenciesOnly: 'true' as const } : {}) },");
  });

  it('a filter by category and by seller narrows the cards, not the figures', () => {
    const page = WEB('pages', 'ManagerReportPage.tsx');
    expect(page).toContain('label="Seller cards by"');
    expect(page).toContain('filterSellerCalls(data.calls.bySeller ?? [], callCategory, callSellerShown)');
    // the figures above the cards are the section's whole numbers still
    expect(page).toContain('<Fig label="Calls made" value={data.calls.done}');
    const card = WEB('components', 'manager', 'SellerCalls.tsx');
    expect(card).toContain('export function filterSellerCalls(');
  });
});
