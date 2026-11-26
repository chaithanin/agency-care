import * as fs from 'fs';
import * as path from 'path';

/**
 * The flag has to reach a screen, or it is the same silence with extra steps.
 *
 * Each of these four lists reads a capped number of rows and three of them show figures summed from
 * those rows. The endpoints now answer with `truncated` and `cap`; these check every screen asks
 * for it and says something, in one shared wording, and that the two leftover `[HR59]` debug logs
 * are gone from the request path they fired on.
 */
const api = (...p: string[]) => path.join(__dirname, '..', '..', 'src', ...p);
const web = (...p: string[]) => path.join(__dirname, '..', '..', '..', 'web', 'src', ...p);

const HELPER = fs.readFileSync(api('common', 'capped-list.ts'), 'utf8');
const DEALS_SVC = fs.readFileSync(api('deals', 'deals.service.ts'), 'utf8');
const LEAD_SVC = fs.readFileSync(api('customer-lead', 'customer-lead.service.ts'), 'utf8');
const NOTICE = fs.readFileSync(web('components', 'TruncatedNotice.tsx'), 'utf8');
const DEALS = fs.readFileSync(web('pages', 'DealsPage.tsx'), 'utf8');
const CLOSED = fs.readFileSync(web('pages', 'ClosedDealsPage.tsx'), 'utf8');
const LEADS = fs.readFileSync(web('pages', 'CustomerManagementPage.tsx'), 'utf8');

describe('every capped read goes through the one helper', () => {
  it('so a cap cannot be written in two places and drift', () => {
    expect(HELPER).toMatch(/export const LIST_CAP/);
    for (const file of [DEALS_SVC, LEAD_SVC]) {
      expect(file).toMatch(/applyCap\(/);
      expect(file).toMatch(/cappedTake\(LIST_CAP\./);
    }
  });

  it('and no list still reads a bare numeric cap', () => {
    // these four were `take: 2000` / `take: 3000` / `take: 5000` written inline
    const board = DEALS_SVC.indexOf('async board(');
    expect(DEALS_SVC.slice(board, DEALS_SVC.indexOf('// ชื่อ sale/closer/agency', board))).not.toMatch(/take: 2000/);
    expect(LEAD_SVC).not.toMatch(/customerLead\.findMany\(\{ where, take: 3000 \}\)/);
  });

  it('the caps are unchanged — this is about the silence, not about reading more', () => {
    expect(HELPER).toMatch(/board: 2000/);
    expect(HELPER).toMatch(/closedDeals: 3000/);
    // raised on purpose 2026-11-26: the Zoho import took the leads list past 3,000, and the scan is
    // light now (full rows for one page only) — see capped-list.ts
    expect(HELPER).toMatch(/leads: 50_000/);
    expect(HELPER).toMatch(/dealReport: 5000/);
  });

  it('the helper never invents a count of the rows it did not read', () => {
    expect(HELPER).not.toMatch(/totalCount|estimated|approxTotal/);
  });
});

describe('the endpoints answer with it', () => {
  it('the board, beside the totals it summed from those rows', () => {
    expect(DEALS_SVC).toMatch(/truncated: read\.truncated,\s*(\r?\n\s*)?cap: LIST_CAP\.board/);
  });

  it('Closed Deals', () => {
    // tolerant of the line break, like the board's assertion above: the return grew a Mango block
    // on 2026-10-26 and these two moved onto separate lines
    expect(DEALS_SVC).toMatch(/truncated: read\.truncated,\s*(\r?\n\s*)?cap: LIST_CAP\.closedDeals/);
  });

  it('the deal report', () => {
    expect(DEALS_SVC).toMatch(/truncated: reportRead\.truncated, cap: LIST_CAP\.dealReport/);
  });

  it('and the leads list', () => {
    expect(LEAD_SVC).toMatch(/truncated: read\.truncated, cap: LIST_CAP\.leads/);
  });
});

describe('and every screen says it, the same way', () => {
  it('there is one wording, not four', () => {
    expect(NOTICE).toMatch(/export default function TruncatedNotice/);
    expect(NOTICE).toMatch(/Showing the first/);
    expect(NOTICE).toMatch(/cover only what is shown/);
  });

  it('the deal board shows it', () => {
    expect(DEALS).toMatch(/\{board\?\.truncated && <TruncatedNotice cap=\{board\.cap \?\? 2000\} what="deals" \/>\}/);
  });

  it('the deal report shows it', () => {
    expect(DEALS).toMatch(/\{data\?\.truncated && <TruncatedNotice cap=\{data\.cap \?\? 5000\} what="deals" \/>\}/);
  });

  it('Closed Deals shows it', () => {
    expect(CLOSED).toMatch(/\{capped\.truncated && <TruncatedNotice cap=\{capped\.cap\} what="closed deals" \/>\}/);
  });

  it('the leads list shows it', () => {
    expect(LEADS).toMatch(/\{data\?\.truncated && <TruncatedNotice cap=\{data\.cap \?\? 3000\} what="leads" \/>\}/);
  });

  it("and the leads count reads as a floor, not a total, when it is one", () => {
    expect(LEADS).toMatch(/\{data\?\.truncated \? '\+' : ''\} records/);
  });
});

describe('the leftover debug logs are gone', () => {
  it('[HR59] fired at warn level on every board load for every non-manager', () => {
    expect(DEALS_SVC).not.toMatch(/HR59/);
  });
});
