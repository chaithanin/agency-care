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

  it('Mango is reached through the DEAL, because Mango has no agency of its own', () => {
    expect(method).toMatch(/matchDeal\(/);
    expect(method).toMatch(/Mango has no agency of its own/);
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
    expect(PAGE).toMatch(/value="disagree"/);
  });

  it('it is a tab on Reports, beside the others', () => {
    expect(HUB).toMatch(/key: 'sale-status', label: 'Sale Status'/);
    for (const k of ['crm360', 'reports', 'kpi']) expect(HUB).toContain(`key: '${k}'`);
  });

  it('and it paginates rather than painting every row', () => {
    expect(PAGE).toMatch(/usePagination\(filtered, 'sale-status'\)/);
    expect(PAGE).toMatch(/<TablePager/);
  });
});
