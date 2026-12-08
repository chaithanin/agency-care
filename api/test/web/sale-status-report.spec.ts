import * as fs from 'fs';
import * as path from 'path';

/**
 * Sale Status (owner, 2026-10-26) — the wiring and the security, which the pure rules cannot cover.
 *
 * The rules decide the figures and have their own tests. What these hold is the part that leaks or
 * misleads if it drifts: who the server lets see whose book, that the page reads the scope from the
 * token and not from a query, and that the page never claims a transfer rule this system does not
 * have.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const SERVICE = fs.readFileSync(repo('api', 'src', 'report', 'report.service.ts'), 'utf8');
const CONTROLLER = fs.readFileSync(repo('api', 'src', 'report', 'report.controller.ts'), 'utf8');
const PAGE = fs.readFileSync(repo('web', 'src', 'pages', 'SaleStatusPage.tsx'), 'utf8');
const HUB = fs.readFileSync(repo('web', 'src', 'pages', 'ReportsHub.tsx'), 'utf8');

const method = (() => {
  const start = SERVICE.indexOf('async saleAgencyStatus(');
  expect(start).toBeGreaterThan(-1);
  const rest = SERVICE.slice(start + 1);
  const next = /\n {2}(?:private |public )?(?:async )?\w+\(/.exec(rest);
  expect(next).not.toBeNull();
  return rest.slice(0, next!.index);
})();

describe('a salesperson sees their own book and nobody else\'s', () => {
  it('the scope comes from the TOKEN, never from the query', () => {
    // a salesperson passing somebody else's saleId must get their own rows regardless
    expect(method).toMatch(/const ownScope = !isManager \? \(user\.employeeId \?\? '__none__'\) : null;/);
    expect(method).toMatch(/\.\.\.\(ownScope \? \{ id: ownScope \} : \{\}\)/);
  });

  it('and the query filter is honoured only for a manager', () => {
    expect(method).toMatch(/\.\.\.\(isManager && q\.saleId \? \{ id: q\.saleId \} : \{\}\)/);
  });

  it('an unresolvable employee scopes to nothing, not to everything', () => {
    // `?? '__none__'` — the failure mode that would otherwise show one person the whole company
    expect(method).toMatch(/\?\? '__none__'/);
  });

  it('isManager is read from user.role, not the UI role switcher', () => {
    expect(method).toMatch(/\['admin', 'super_admin', 'manager'\]\.includes\(user\.role\)/);
    expect(method).not.toMatch(/activeRole/);
  });

  it('the route exists and admits a salesperson', () => {
    expect(CONTROLLER).toMatch(/@Get\('sale-agency-status'\)/);
    const at = CONTROLLER.indexOf("@Get('sale-agency-status')");
    const roles = CONTROLLER.slice(CONTROLLER.lastIndexOf('@Roles(', at), at);
    expect(roles).toMatch(/'sales'/);
  });
});

describe('the figures come from the shared rules, not from the endpoint', () => {
  it('rows and summary are built by the rules file', () => {
    expect(method).toMatch(/buildRows\(\{/);
    expect(method).toMatch(/summary: summaryOf\(rows\)/);
    expect(SERVICE).toMatch(/from '\.\/sale-agency-status\.rules'/);
  });

  it('a room\'s status comes from roomsByAgency — latest event wins', () => {
    expect(method).toMatch(/rooms: roomsByAgency\(events as never\)/);
  });

  // Moved 2026-12-08: the agency of a Mango sale is found in one place, for every report that shows one.
  it('Mango has no agency of its own: it comes from our deal on the room, or from the room in Booking', () => {
    expect(method).toMatch(/this\.rooms\.load\(instants, reads/);
    const rooms = fs.readFileSync(repo('api', 'src', 'work-ledger', 'room-sales.service.ts'), 'utf8');
    expect(rooms).toMatch(/matchDeal\(/);
    expect(rooms).toMatch(/\.\.\.\(own \?\? agencyOf\(room\?\.agency \?\? null\)\)/);
  });

  it('a room comes from Booking itself; the stored events only when Booking cannot be read', () => {
    expect(method).toMatch(/const bookingRead = live\.booking\.connected && !live\.booking\.error/);
    expect(method).toMatch(/const events = bookingRead\s+\? live\.taken/);
  });

  it('no agency assigned to anyone means an empty report, not a full-table scan', () => {
    expect(method).toMatch(/if \(!agencyIds\.size\)/);
  });
});

describe('the page says what it is counting', () => {
  it('the agency card is distinct and says the rows are not', () => {
    expect(PAGE).toMatch(/an agency can have several sellers/);
  });

  it('it prints every rule the server sent, rather than restating them locally', () => {
    expect(PAGE).toMatch(/data\.basis\.counting/);
    expect(PAGE).toMatch(/data\.basis\.sources/);
    expect(PAGE).toMatch(/data\.basis\.booked/);
    expect(PAGE).toMatch(/data\.basis\.transfer/);
  });

  it('an empty Mango column says why, instead of reading as "nothing was sold"', () => {
    expect(PAGE).toMatch(/!data\.mangoAvailable/);
    expect(PAGE).toMatch(/not evidence that nothing was sold/);
  });

  it('transfer is Not verified and nothing on the page claims a rule', () => {
    expect(PAGE).toMatch(/Not verified/);
    expect(PAGE).not.toMatch(/Eligible|eligibility rule/);
  });

  it('the disagreement column exists — it is the point of the report', () => {
    expect(PAGE).toMatch(/r\.disagreement\.length === 0/);
    // the choices of the filter, and what each card opens, are one list since 2026-12-08
    expect(PAGE).toMatch(/Object\.entries\(SALE_FILTERS\)/);
    expect(PAGE).toMatch(/showRows\('disagree'\)/);
  });

  it('it is a tab on Reports, beside the others', () => {
    expect(HUB).toMatch(/key: 'sale-status', label: 'Sale Status'/);
    for (const k of ['crm360', 'reports', 'kpi']) expect(HUB).toContain(`key: '${k}'`);
  });

  it('and it paginates rather than painting every row', () => {
    // Over GROUPS since 2026-10-27, not rows: paging over rows could split one seller's book
    // across a page boundary, which is the thing the grouping exists to stop.
    expect(PAGE).toMatch(/usePagination\(groups, 'sale-status'\)/);
    expect(PAGE).toMatch(/<TablePager/);
  });
});

/**
 * Grouped by salesperson (owner, 2026-10-27): split it by salesperson name, click to see which
 * agencies are in that seller's book and what statuses they are in, and click an agency to open it.
 */
describe('one row per salesperson, expanding to their agencies', () => {
  it('groups through the shared helper rather than grouping inline', () => {
    // the helper has its own tests (test/report/sale-status-groups.spec.ts); inline reduces here
    // would be the same arithmetic again, untested, free to drift
    expect(PAGE).toMatch(/from '\.\.\/utils\/saleStatusGroups'/);
    expect(PAGE).toMatch(/groupBySeller\(filtered\)/);
  });

  it('the group is built from the FILTERED rows, so a seller\'s line matches what is listed under it', () => {
    // a parent total computed from everything while its children are filtered is the
    // "two rules, one number" bug: the row and its own expansion would disagree
    expect(PAGE).not.toMatch(/groupBySeller\(rows\)/);
    expect(PAGE).toMatch(/not each seller's whole book/);
  });

  it('the agencies are collapsed behind a click, not summarised away', () => {
    expect(PAGE).toMatch(/<Collapse in=\{isOpen\}/);
    for (const col of ['CTN rooms', 'Booked', 'Deal value', 'Mango value', 'Latest', 'Transfer']) {
      expect(PAGE).toContain(col);
    }
  });

  it('the collapsed row shows which statuses and how many of each', () => {
    expect(PAGE).toMatch(/g\.statuses\.map/);
    expect(PAGE).toMatch(/\$\{s\.status\} \$\{s\.count\}/);
  });

  it('an agency row opens that agency', () => {
    expect(PAGE).toMatch(/nav\(`\/agencies\/\$\{r\.agencyId\}`\)/);
    expect(PAGE).toMatch(/Open this agency/);
  });

  it('exports to CSV and PDF, both from the shared row builder', () => {
    // CSV not .xlsx (owner, 2026-10-27) — no spreadsheet library is installed, and the file opens
    // in Excel either way. One builder for both, so the spreadsheet and the printout cannot
    // disagree about what the report says.
    expect(PAGE).toMatch(/from '\.\.\/utils\/saleStatusExport'/);
    expect(PAGE).toMatch(/buildSaleStatusRows\(groups, formatDate\)/);
    expect(PAGE).toMatch(/>Export CSV</);
    expect(PAGE).toMatch(/>Export PDF</);
    // Assert the BUTTON and the DEPENDENCY, not the word: a first attempt forbade the substring
    // `.xlsx` anywhere in the file and was tripped by the comment explaining the decision — a
    // guard matching its own prose, which this codebase has met before.
    expect(PAGE).not.toMatch(/>Export Excel</);
    expect(PAGE).not.toMatch(/from 'xlsx'|require\('xlsx'\)/);
    const webPkg = JSON.parse(fs.readFileSync(repo('web', 'package.json'), 'utf8'));
    const deps = { ...webPkg.dependencies, ...webPkg.devDependencies };
    expect(Object.keys(deps).filter((d) => /xlsx|exceljs/i.test(d))).toEqual([]);
  });

  it('exports EVERY page, not just the rows currently paged', () => {
    // exporting pg.pageRows would cap the file at one page of sellers while the header said
    // otherwise — the capped-total bug in file form
    expect(PAGE).not.toMatch(/buildSaleStatusRows\(pg\.pageRows/);
  });

  it('the exported file carries the filter caveat and the server\'s rules', () => {
    expect(PAGE).toMatch(/filtered: hasFilter/);
    expect(PAGE).toMatch(/saleStatusNotes\(meta\)/);
    expect(PAGE).toMatch(/basis: data \? \[data\.basis\.counting/);
  });

  it('the agency detail route it links to actually exists', () => {
    // a link to a path with no route is a 404 the page cannot see
    const app = fs.readFileSync(repo('web', 'src', 'App.tsx'), 'utf8');
    expect(app).toMatch(/path="\/agencies\/:id"/);
  });
});
