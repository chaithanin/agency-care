import * as fs from 'fs';
import * as path from 'path';

/**
 * Closed Deals mapped against Mango (owner, 2026-10-26).
 *
 * The rules have their own unit tests. What this pins is the wiring and the presentation, where
 * the damaging mistakes are: a page that reads a live ERP on every request, a column that turns one
 * broken integration into a finding on every line, and a reconciliation nobody can export.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const SERVICE = fs.readFileSync(repo('api', 'src', 'deals', 'deals.service.ts'), 'utf8');
const PAGE = fs.readFileSync(repo('web', 'src', 'pages', 'ClosedDealsPage.tsx'), 'utf8');

const closedDeals = (() => {
  const start = SERVICE.indexOf('async closedDeals(');
  expect(start).toBeGreaterThan(-1);
  const rest = SERVICE.slice(start + 1);
  // the next method declaration, found by pattern — naming a neighbour breaks when one is inserted
  const next = /\n {2}(?:private |public )?(?:async )?\w+\(/.exec(rest);
  expect(next).not.toBeNull();
  return rest.slice(0, next!.index);
})();

describe('the server side', () => {
  it('reconciles through the shared rule rather than matching inline', () => {
    expect(SERVICE).toMatch(/from '\.\.\/integrations\/mango-re\/deal-match\.rules'/);
  });

  it('passes a comparison window derived from the deals actually shown', () => {
    // Without it the orphan list compares every Mango sale ever made against one page of deals, and
    // Mango holds EVERY sale the company made — hundreds of ordinary direct sales under a heading
    // that reads as an accusation. The first version of this guard asserted the three-argument call
    // and therefore PASSED when the window was removed; it names the fourth argument now.
    expect(closedDeals).toMatch(
      /reconcile\(items, mango\.rows, mango\.health, windowOf\(items\.map\(\(i\) => i\.closedAt\)\)\)/,
    );
    expect(closedDeals).not.toMatch(/reconcile\(items, mango\.rows, mango\.health\)/);
  });

  it('sends the caption that says what Mango is, not only the matching basis', () => {
    expect(closedDeals).toMatch(/onlyBasis: MANGO_ONLY_BASIS/);
  });

  it('reads the CACHED Mango table, never calls Mango from a page request', () => {
    const helper = SERVICE.slice(SERVICE.indexOf('private async mangoForClosedDeals()'));
    expect(helper.slice(0, 900)).toMatch(/prisma\.mangoSale\.findMany/);
    // a page request must not depend on an ERP session
    expect(helper.slice(0, 900)).not.toMatch(/MangoClient|fetchCompany|axios|fetch\(/);
  });

  it('a Mango read failure leaves the page working instead of 500ing it', () => {
    const at = SERVICE.indexOf('private async mangoForClosedDeals()');
    const helper = SERVICE.slice(at, at + 1600);
    // A per-call `.catch()` is NOT enough and the first version of this guard accepted one: if the
    // Prisma client has no `mangoSale` model, the property access throws before there is a promise
    // to catch. The whole read has to be inside try/catch.
    expect(helper).toMatch(/try \{[\s\S]*?\} catch \(e\) \{[\s\S]*?return unavailable;/);
    expect(helper).toMatch(/Mango figures unavailable/);
  });

  it('sends Mango\'s own health, so the page can explain itself', () => {
    // the health is built in the helper, which is the method AFTER closedDeals — so this reads the
    // helper's own slice rather than the one above, which stops at the next declaration
    const at = SERVICE.indexOf('private async mangoForClosedDeals()');
    const helper = SERVICE.slice(at, at + 1800);
    expect(helper).toMatch(/connected: mangoConnected\(\)/);
    expect(helper).toMatch(/rows: rows\.length/);
    expect(helper).toMatch(/lastSyncedAt/);
    // and closedDeals passes it on under a name the page reads
    expect(closedDeals).toMatch(/mango: \{\s*\.\.\.mango\.health,/);
  });

  it('sends the unit, which is what Mango can be matched on', () => {
    expect(closedDeals).toMatch(/unit: d\.unit \?\? null/);
  });

  it('caps the Mango-only list and says when it did', () => {
    // #15 (2026-12-15): the list is management's alone (`mangoOnly`), since a seller now reads this tab
    // for their own deals; booking/booking-seller-sight.spec.ts holds that a seller gets none of it.
    expect(closedDeals).toMatch(/const mangoOnly = sight\.all \? rec\.mangoOnly : \[\];/);
    expect(closedDeals).toMatch(/mangoOnly\.slice\(0, 200\)/);
    expect(closedDeals).toMatch(/onlyTruncated: mangoOnly\.length > 200/);
  });
});

describe('the page', () => {
  it('keeps "Mango unavailable" a separate state from "Not in Mango"', () => {
    // one broken integration must not read as a finding on every line
    expect(PAGE).toMatch(/mango_unavailable: \{ label: 'Mango unavailable'/);
    expect(PAGE).toMatch(/not_in_mango: \{ label: 'Not in Mango'/);
  });

  it('shows a banner when Mango has nothing, and says which reason', () => {
    expect(PAGE).toMatch(/mango\.rows === 0 \|\| !mango\.connected/);
    expect(PAGE).toMatch(/credentials are not set/);
    expect(PAGE).toMatch(/cached table is empty/);
  });

  it('shows the counts only when there is Mango data to count against', () => {
    expect(PAGE).toMatch(/mango && mango\.rows > 0 &&/);
  });

  it('says how each row was matched, because a unit-only match is weaker evidence', () => {
    expect(PAGE).toMatch(/MATCHED_ON_LABEL/);
    expect(PAGE).toMatch(/matched on unit alone/);
  });

  it('lists what Mango has that nothing here claims, captioned honestly', () => {
    expect(PAGE).toMatch(/In Mango, with no deal here/);
    // the caption comes from the server's own wording, which explains that Mango holds every sale
    expect(PAGE).toMatch(/\{mango\.onlyBasis \?\?/);
    // and no longer asserts a missed credit on every line
    expect(PAGE).not.toMatch(/nobody here is credited with them/);
  });

  it('exports the Mango columns too', () => {
    const csv = PAGE.slice(PAGE.indexOf('const exportCsv'), PAGE.indexOf('const exportCsv') + 1400);
    expect(csv).toMatch(/'Mango Status'/);
    expect(csv).toMatch(/'Mango Net'/);
    expect(csv).toMatch(/MANGO_LABEL\[d\.mango\.status\]\.label/);
  });

  it('the loading skeleton matches the real column count', () => {
    // a header row and a skeleton that disagree make the table jump on every load
    const headers = /\{\[('[^']*',?\s*)+\]\.map\(\(h\) => <TableCell key=\{h\}>/.exec(PAGE);
    expect(headers).not.toBeNull();
    const count = (headers![0].match(/'/g) ?? []).length / 2;
    expect(count).toBe(14);
    // plus the running number in front (2026-12-09), plus Restore for managers
    expect(PAGE).toContain('<RowNoHead />');
    expect(PAGE).toMatch(/TableSkeleton cols=\{canManage \? 16 : 15\}/);
  });
});
