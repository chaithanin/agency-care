import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { ROLES_KEY, ROLE_IMPLIES } from '../../src/auth/guards';
import { VisitController } from '../../src/visit/visit.controller';
import { AssignmentController } from '../../src/assignment/assignment.controller';
import { managesAssignments as serverManages } from '../../src/assignment/assignment.rules';
import {
  ASSIGN_KEEPS_SELLERS, BULK_PLAN_ROLES, customersMoveWarning, inListOrder, mayActOnAgencies, mayBulkPlan,
} from '../../../web/src/utils/agencyBulk';
import { managesAssignments as webManages } from '../../../web/src/auth/assignmentAccess';

/**
 * Bulk actions from every agency tab (owner, 15 Dec #8): tick agencies on any agency list and create
 * visit / call / text plans - with the Create Visit Plans dialog All Agencies had, not a second one -
 * and, where it fits, assign a seller through the one bulk assignment there is, under its own rules,
 * with a confirmation that says plainly that the customers move too.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

const ROLES = Object.keys(ROLE_IMPLIES);

describe('who sees which action is who the server lets do it', () => {
  it('Create plans: the roles the bulk plan routes admit, on the permanent role', () => {
    for (const handler of ['previewBulkPlans', 'bulkCreatePlans'] as const) {
      const required: string[] = Reflect.getMetadata(ROLES_KEY, (VisitController.prototype as any)[handler]);
      // the guard: super_admin passes; anyone else needs one of the required among their grants
      const admitted = ROLES.filter((r) => r === 'super_admin' || (ROLE_IMPLIES[r] ?? [r]).some((g) => required.includes(g)))
        // read_only holds 'sales' but may not write
        .filter((r) => r !== 'read_only');
      expect([...BULK_PLAN_ROLES].sort()).toEqual(admitted.sort());
    }
    expect(mayBulkPlan({ role: 'sales' })).toBe(true);
    expect(mayBulkPlan({ role: 'hr' })).toBe(false);
    expect(mayBulkPlan({ role: 'read_only' })).toBe(false);
  });

  it('Assign seller: managers and administrators only, the rule POST /assignments/bulk checks', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AssignmentController)).toEqual(['admin', 'closer']);
    for (const role of ROLES) {
      for (const activeRole of [undefined, ...ROLES]) {
        const u = { role, activeRole };
        expect([role, activeRole, webManages(u as never)]).toEqual([role, activeRole, serverManages(u as never)]);
      }
    }
    const actions = WEB('components', 'agency', 'AgencyBulkActions.tsx');
    expect(actions).toContain('const assign = managesAssignments(user);');
    expect(actions).toMatch(/\.\.\.\(assign \? \[\{ label: 'Assign seller'/);
  });

  it('nobody gets tick boxes for nothing', () => {
    expect(mayActOnAgencies({ role: 'hr' } as never)).toBe(false);
    expect(mayActOnAgencies({ role: 'closer' } as never)).toBe(true);
  });
});

describe('every agency list has them', () => {
  const PAGES = ['AgenciesPage', 'SalesAgencyListPage', 'FocusListPage', 'AgencyPerformancePage', 'AgencySalesPage'];

  it.each(PAGES)('%s opens the shared bulk actions', (page) => {
    const src = WEB('pages', `${page}.tsx`);
    expect(src).toContain("import AgencyBulkActions");
    expect(src).toMatch(/<AgencyBulkActions selected=\{selectedAgencies\}/);
    // no page keeps a dialog or a request of its own
    expect(src).not.toContain("'/visits/plans/bulk'");
    expect(src).not.toContain("'/assignments/bulk'");
  });

  it.each(PAGES.filter((p) => p !== 'AgenciesPage'))('%s shows its tick boxes only to someone who can act on them', (page) => {
    const src = WEB('pages', `${page}.tsx`);
    expect(src).toContain('const canAct = mayActOnAgencies(user);');
    expect(src).toContain('{canAct && <AgencyBulkActions');
  });

  it('Performance and Agency Sales tick only rows that are an agency', () => {
    expect(WEB('pages', 'AgencyPerformancePage.tsx')).toContain('{a.agencyId && (\n                      <Checkbox');
    expect(WEB('pages', 'AgencySalesPage.tsx')).toContain("{l.link?.status === 'linked' && (\n                                  <Checkbox");
  });

  it('New Acquisition, Scores and Mango Commission are left as they were', () => {
    // acquisition leads are not agencies yet; Scores is another change's; Mango Commission lists bookings by day
    for (const page of ['AgencyAcquisitionPage', 'AgencyScorePage', 'MangoCommissionPage']) {
      expect(WEB('pages', `${page}.tsx`)).not.toContain('AgencyBulkActions');
    }
  });

  it('the ticked agencies go in the order the list shows them, then any ticked under another filter', () => {
    const a = { id: 'a' }, b = { id: 'b' }, c = { id: 'c' };
    expect(inListOrder([c, a], [a, b, c], new Set(['a', 'b', 'c']))).toEqual([c, a, b]);
    expect(inListOrder([c, a], [a, b, c], new Set(['b']))).toEqual([b]);
  });
});

describe('the bulk assignment says the customers move', () => {
  it('in plain words, before anything is done', () => {
    const text = customersMoveWarning(3, 'Naam');
    expect(text).toContain('Customers move too.');
    expect(text).toContain('Every customer registered to these 3 agencies will be given to Naam');
    expect(text).toContain('the seller they have now is taken off them');
    expect(text).toContain('cannot be undone from here');
    expect(customersMoveWarning(1, 'Naam')).toContain('registered to this agency');
    expect(ASSIGN_KEEPS_SELLERS).toContain('sellers already on an agency stay on it');
  });

  it('has to be ticked, and the button says what it does', () => {
    const dlg = WEB('components', 'agency', 'BulkAssignDialog.tsx');
    expect(dlg).toContain('customersMoveWarning(agencies.length,');
    expect(dlg).toContain('disabled={busy || !seller || !understood || !agencies.length}');
    expect(dlg).toContain('Assign and move customers');
    // the one bulk assignment, one item per agency, and the active sellers to choose from
    expect(dlg).toContain("api.post<{ assigned: number; ownersSet: number; full?: number }>('/assignments/bulk', {");
    expect(dlg).toContain('items: agencies.map((a) => ({ agencyId: a.id, employeeId: seller })),');
    expect(dlg).toContain("api.get<EmpOpt[]>('/employees/options', { params: { position: ASSIGNEE_POSITIONS } })");
  });

  it('what it says is what the server does', () => {
    const svc = SRC('assignment', 'assignment.service.ts');
    // customers: their seller list becomes the one seller - where that seller becomes the main seller (2026-12-22)
    expect(svc).toContain("data: { ownerIds: [it.employeeId] },");
    expect(svc).toContain("change.set.some((w) => w.employeeId === it.employeeId && w.role === 'main')");
    // the agency: added as main or co-seller, so the sellers already on it stay; and it is marked Focus
    expect(svc).toContain('const change = addSeller(before, { employeeId: it.employeeId');
    expect(SRC('assignment', 'agency-sellers.ts')).toContain('await db.agencyAssignment.upsert({');
    expect(svc).toContain("data: { isFocus: true }");
    expect(svc).toContain('if (!managesAssignments(user)) throw new ForbiddenException(BULK_MANAGERS_ONLY);');
    expect(SRC('assignment', 'assignment.controller.ts')).toContain('this.service.assertMayBulkAssign(user);');
  });
});

describe('the plans dialog is the one All Agencies had', () => {
  const dlg = WEB('components', 'agency', 'BulkPlansDialog.tsx');
  it('reviews on the server, then creates in one request, with every choice the owner asked for', () => {
    for (const s of [
      "'/visits/plans/bulk/preview'", "'/visits/plans/bulk'", '<PlanSpreadReview', 'label="Agencies per day"',
      'PLAN_ACTIVITY_OPTIONS.map(', 'label="Guidance for the seller"', '<PendingAttachments files={bulkFiles}',
      'label="Also give these plans to"', 'attachFilesToPlans(',
    ]) expect(dlg).toContain(s);
  });
  it('the agencies it plans are the ones passed in, not a page\'s own rows', () => {
    expect(dlg).toContain('agencyIds: agencies.map((a) => a.id),');
    expect(dlg).not.toMatch(/\brows\.find\(/);
  });
});
