import * as fs from 'fs';
import * as path from 'path';

/**
 * Every section of an agency's page can take new work or new data from where it is (owner,
 * 2026-11-26, screenshot of the Staff tab reading "No staff recorded" with nothing to press).
 *
 * The API already had staff add / edit / leave / delete and commission add / delete; no screen
 * called them. The Assessments button pointed at `/sale-assessment`, a route that does not exist.
 */
const web = (...p: string[]) => fs.readFileSync(path.join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const PAGE = web('pages', 'AgencyDetailPage.tsx');
const APP = web('App.tsx');

describe('a task can be raised from every tab', () => {
  it('one Add task button above every tab but Overview, on this agency', () => {
    expect(PAGE).toMatch(/tab !== 'Overview' && \(/);
    expect(PAGE).toMatch(/<AddTaskDialog open=\{taskOpen\}[\s\S]{0,80}agencyId=\{String\(id\)\}/);
  });

  it('adding one remounts the tab, so the Tasks list shows it without a reload', () => {
    expect(PAGE).toMatch(/onCreated=\{\(\) => setTabKey\(\(k\) => k \+ 1\)\}/);
    expect(PAGE).toMatch(/<Box key=\{tabKey\}>/);
  });

  it('the task dialog sends the agency (POST /tasks already accepted it)', () => {
    // 2026-12-05: the agency the caller gives, else the one picked in the dialog
    expect(web('components', 'AddTaskDialog.tsx')).toContain('agencyId: agencyId ?? agency?.id ?? undefined,');
  });
});

describe('Staff', () => {
  const STAFF = web('components', 'agency', 'AgencyStaffTab.tsx');

  it('uses the endpoints that were there all along', () => {
    expect(STAFF).toContain('api.post(`/agencies/${agencyId}/staff`');
    expect(STAFF).toContain('api.patch(`/agencies/staff/${(edit as Staff).id}`');
    expect(STAFF).toContain('api.delete(`/agencies/staff/${(edit as Staff).id}`');
  });

  it('leaving keeps the person; delete asks first', () => {
    expect(STAFF).toContain('{ isActive: active }');
    expect(STAFF).toContain('Delete for good');
  });

  it('offers the form only to roles the server lets save it', () => {
    expect(STAFF).toContain('can(user, ADMIN_OR_CLOSER_ROLES)');
    expect(PAGE).toContain("import AgencyStaffTab from '../components/agency/AgencyStaffTab';");
    expect(PAGE).not.toMatch(/function AgencyStaffTab\(/);
  });
});

describe('Commission', () => {
  const COM = web('components', 'agency', 'AgencyCommissionTab.tsx');
  it('adds and deletes through the existing routes, for the roles they allow', () => {
    expect(COM).toContain('api.post(`/agencies/${agencyId}/commissions`');
    expect(COM).toContain('api.delete(`/agencies/${agencyId}/commissions/${deleting.id}`)');
    expect(COM).toMatch(/COMMISSION_EDIT_ROLES = \['manager', 'super_admin', 'admin', 'closer'\]/);
    const ctl = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'agency', 'agency.controller.ts'), 'utf8');
    expect(ctl).toMatch(/@Roles\('admin', 'closer', 'super_admin'\)\s*@Post\(':id\/commissions'\)/);
  });
});

describe('Leads, Expenses, Assessments open their forms with this agency chosen', () => {
  it('New lead: the customer form, preset to this agency', () => {
    expect(PAGE).toMatch(/<CustomerFormDialog presetLeadType="agency" presetAgency=\{\{ id: agency\.id/);
    expect(web('components', 'CustomerFormDialog.tsx')).toMatch(/if \(!id && presetAgency\)/);
  });

  it('New expense: the expense page reads ?new=1&agencyId=', () => {
    expect(web('components', 'agency', 'AgencyExpensesTab.tsx')).toContain('/expenses?new=1&agencyId=');
    expect(web('pages', 'ExpensePage.tsx')).toMatch(/searchParams\.get\('new'\) !== '1'/);
    expect(APP).toMatch(/path="\/expenses"/);
  });

  it('Rate this agency goes to a route that exists, with the agency chosen', () => {
    const tab = web('components', 'agency', 'AgencyAssessmentsTab.tsx');
    expect(tab).toContain('/sale-assessments?agencyId=');
    expect(tab).not.toMatch(/navigate\('\/sale-assessment'\)/);
    expect(APP).toMatch(/path="\/sale-assessments"/);
    expect(APP).not.toMatch(/path="\/sale-assessment"/);
    expect(web('pages', 'SaleAssessmentPage.tsx')).toMatch(/searchParams\.get\('agencyId'\)/);
  });
});
