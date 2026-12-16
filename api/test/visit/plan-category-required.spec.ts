import { readFileSync } from 'fs';
import { join } from 'path';
import { BadRequestException } from '@nestjs/common';
import { NO_CALL_OR_TEXT, NO_PLAN_CATEGORY, planCategoryProblem } from '../../src/visit/plan-category.rules';
import { WORKFLOW_TEMPLATES } from '../../src/visit/visit-workflow.service';
import { VisitService } from '../../src/visit/visit.service';
import { rowsMissingCategory, rowsMissingCallOrText } from '../../../web/src/api/planSpread';
import { REPORT_TYPES } from '../../../web/src/utils/reportTypes';

/**
 * #20 Activity Plan category is required (owner, 2026-12-15; the report showed "Call or text not
 * chosen"). Every plan a person makes says what it is: the forms ask, and the endpoints refuse a
 * plan without it. Plans already saved are not touched.
 */

const ROOT = join(__dirname, '..', '..', '..');
const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
const read = (p: string) => strip(readFileSync(join(ROOT, p), 'utf8'));

describe('the rule', () => {
  it('no category, or a blank one, is the problem; Call / Text also needs Call or Text', () => {
    expect(planCategoryProblem({})).toBe(NO_PLAN_CATEGORY);
    expect(planCategoryProblem({ workflowTemplate: '  ' })).toBe(NO_PLAN_CATEGORY);
    expect(planCategoryProblem({ workflowTemplate: null })).toBe(NO_PLAN_CATEGORY);
    expect(planCategoryProblem({ workflowTemplate: 'call_appointment' })).toBe(NO_CALL_OR_TEXT);
    expect(planCategoryProblem({ workflowTemplate: 'call_appointment', plannedCommunicationType: '' })).toBe(NO_CALL_OR_TEXT);
    expect(planCategoryProblem({ workflowTemplate: 'call_appointment', plannedCommunicationType: 'text' })).toBeNull();
    expect(planCategoryProblem({ workflowTemplate: 'routine_visit' })).toBeNull();
    expect(planCategoryProblem({ workflowTemplate: 'agency_called_us' })).toBeNull();
  });
});

describe('POST /visits/plans refuses a plan without its category, before anything is read or written', () => {
  const prisma = () => ({
    agency: { findUnique: jest.fn() }, employee: { findUnique: jest.fn() },
    visitPlan: { create: jest.fn(), createMany: jest.fn() },
  });
  const svc = (p: any) => new VisitService(p, { get: (_k: string, d: any) => d } as any, {} as any, { emitChange: jest.fn() } as any);
  const MANAGER = { id: 'u-mgr', role: 'admin', employeeId: null } as any;
  const BASE = { agencyId: 'ag-1', employeeId: 'emp-1', planDate: '2026-12-24' };

  it.each([
    [{}, NO_PLAN_CATEGORY],
    [{ workflowTemplate: '' }, NO_PLAN_CATEGORY],
    [{ workflowTemplate: 'call_appointment' }, NO_CALL_OR_TEXT],
    [{ workflowTemplate: 'call_appointment', isRecurring: true, recurringFreq: 'weekly', recurringUntil: '2027-01-31' }, NO_CALL_OR_TEXT],
  ])('%j', async (extra, message) => {
    const p = prisma();
    const err = await svc(p).createPlan({ ...BASE, ...extra } as any, MANAGER).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.message).toBe(message);
    expect(p.agency.findUnique).not.toHaveBeenCalled();
    expect(p.visitPlan.create).not.toHaveBeenCalled();
    expect(p.visitPlan.createMany).not.toHaveBeenCalled();
  });
});

describe('the forms ask for it, and cannot send a plan without it', () => {
  const PLANS = read('web/src/pages/PlansPage.tsx');
  // The Agencies tabs' Create Visit Plans dialog moved into one shared component (PR #598, 2026-12-16).
  const AGENCIES = read('web/src/components/agency/BulkPlansDialog.tsx');
  const REVIEW = read('web/src/components/PlanSpreadReview.tsx');

  it('every category the Add plan form offers is one the server accepts', () => {
    for (const t of REPORT_TYPES) expect([t.key, t.template in WORKFLOW_TEMPLATES]).toEqual([t.key, true]);
  });

  it('Add plan: a required Category of the ten report types, refused without one, sent as the template (and Call or Text)', () => {
    expect(PLANS).toMatch(/<TextField select required label="Category" value=\{form\.category\}/);
    expect(PLANS).toMatch(/\{REPORT_TYPES\.map\(\(ty\) => <MenuItem key=\{ty\.key\} value=\{ty\.key\}>\{ty\.label\}<\/MenuItem>\)\}/);
    expect(PLANS).toMatch(/const category = reportTypeByKey\(form\.category\);\s*if \(!category\) \{ setError\('Choose the category of the plan'\); return; \}/);
    expect(PLANS).toMatch(/workflowTemplate: category\.template,\s*\.\.\.\(category\.callOrText \? \{ plannedCommunicationType: category\.callOrText \} : \{\}\),/);
    // a draft saved before the field existed still has one to fill
    expect(PLANS).toMatch(/setForm\(\{ \.\.\.blankPlanForm\(\), \.\.\.d \}\)/);
  });

  it('Smart Replacement: the replacement is the same kind of activity as the plan it replaces', () => {
    const fn = PLANS.slice(PLANS.indexOf('const applyReplacement = async'), PLANS.indexOf('setApplyingId(null)', PLANS.indexOf('const applyReplacement = async')));
    expect(fn).toMatch(/workflowTemplate: template,/);
    expect(fn).toMatch(/\.\.\.\(callOrText \? \{ plannedCommunicationType: callOrText \} : \{\}\),/);
    expect(fn).toMatch(/if \(!template \|\| \(template === CALL_TEXT_TEMPLATE && !callOrText\)\) \{/);
  });

  it('the bulk forms: no "Not set", Create held while any row has no category', () => {
    expect(REVIEW).not.toMatch(/Not set/);
    expect(REVIEW).toMatch(/label="Category" required value=\{r\.category\}/);
    expect(PLANS).not.toMatch(/<em>Not set<\/em>/);
    expect(PLANS).toMatch(/if \(!bulkPlan\.category\) \{ setBulkMsg\('Choose the category of these plans'\); return; \}/);
    for (const page of [PLANS, AGENCIES]) {
      expect(page).toMatch(/rowsMissingCategory\(bulkRows\)\.length > 0 \|\| rowsMissingCallOrText\(bulkRows\)\.length > 0/);
      expect(page).toMatch(/if \(rowsMissingCategory\(bulkRows\)\.length\) \{ setBulkMsg\('Choose the category of every plan'\); return; \}/);
    }
  });

  it('a row with no category is found, a duplicate one too (the server refuses the whole request)', () => {
    const row = (p: Record<string, unknown>) => ({ day: '2026-12-16', agencyId: 'a', category: 'routine_visit', duplicate: false, ...p }) as any;
    expect(rowsMissingCategory([row({}), row({ category: '' }), row({ category: '', duplicate: true })])).toHaveLength(2);
    expect(rowsMissingCallOrText([row({ category: 'call_appointment' }), row({ category: 'call_appointment', callOrText: 'call' })])).toHaveLength(1);
  });
});

describe('every place that creates plans, and what it does about the category', () => {
  it('the people\'s endpoints refuse; the call-confirm copy keeps the original\'s; the system\'s writers are left as they were', () => {
    const visit = read('api/src/visit/visit.service.ts');
    expect(visit).toMatch(/const noCategory = planCategoryProblem\(dto\);\s*if \(noCategory\) throw new BadRequestException\(noCategory\);/);
    expect(visit).toMatch(/throw new BadRequestException\(`\$\{NO_PLAN_CATEGORY\}: send the plans as items, each with its category`\);/);
    expect(read('api/src/visit/plan-spread.rules.ts')).toMatch(/planCategoryProblem\(/);
    expect(read('api/src/agency-matrix/agency-matrix.service.ts')).toMatch(/=== CALL_TEXT_TEMPLATE_KEY && !callOrText\.value\) throw new BadRequestException\(NO_CALL_OR_TEXT\)/);
    // assignment plans, auto-assign and the switched-off AI planner: unchanged (their writes are counted in call-or-text-at-plan-time.spec.ts)
    for (const f of ['assignment-plan/assignment-plan.service.ts', 'autoassign/autoassign.service.ts', 'scheduling/scheduling.service.ts']) {
      expect([f, /plan-category\.rules|planCategoryProblem/.test(read(`api/src/${f}`))]).toEqual([f, false]);
    }
  });
});
