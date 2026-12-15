import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { VisitService } from '../../src/visit/visit.service';
import { VisitWorkflowService } from '../../src/visit/visit-workflow.service';
import { CreatePlanDto } from '../../src/visit/dto/visit.dto';

/**
 * #PHASE3A regression tests — VisitPlan.workflowTemplate exposed at creation time.
 *
 * Scope: CreatePlanDto validation, VisitService.createPlan() persistence (single + recurring),
 * VisitWorkflowService.listTemplates() (the new GET /visits/workflow-templates source), and
 * templateFor()'s existing explicit-override precedence (re-exercised, not changed).
 *
 * Convention: instantiate services with a mocked PrismaService (no DB) — same pattern as
 * test/deals/salesperson-or.spec.ts and test/agency-matrix/sync-visit-plan.spec.ts.
 */

function makeVisitService(prisma: any): VisitService {
  const config = { get: (_key: string, def: any) => def } as any;
  const storage = {} as any;
  const realtime = { emitChange: jest.fn() } as any;
  return new VisitService(prisma, config, storage, realtime);
}

function makeWorkflowService(prisma: any): VisitWorkflowService {
  const audit = { log: jest.fn().mockResolvedValue(undefined) } as any;
  const realtime = { emitChange: jest.fn() } as any;
  const messaging = { notifyEmployee: jest.fn().mockResolvedValue(undefined) } as any;
  return new VisitWorkflowService(prisma, audit, realtime, messaging);
}

const MANAGER_USER = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as any;

function prismaForCreate() {
  return {
    agency: { findUnique: jest.fn().mockResolvedValue({ id: 'ag-1', name: 'Agency One' }) },
    employee: { findUnique: jest.fn().mockResolvedValue({ id: 'emp-1', name: 'Sales One', position: 'sales' }) },
    visitPlan: {
      create: jest.fn().mockResolvedValue({ id: 'vp-1' }),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([]), // checkPendingReports() → pendingReports()
    },
    auditLog: { create: jest.fn().mockResolvedValue(undefined) },
  } as any;
}

const BASE_DTO = { agencyId: 'ag-1', employeeId: 'emp-1', planDate: '2026-08-20' };

describe('CreatePlanDto — workflowTemplate validation', () => {
  it('accepts a valid workflowTemplate key', async () => {
    const dto = plainToInstance(CreatePlanDto, { ...BASE_DTO, workflowTemplate: 'training' });
    const errors = await validate(dto);
    expect(errors.filter((e) => e.property === 'workflowTemplate')).toHaveLength(0);
  });

  it('accepts an omitted workflowTemplate (optional)', async () => {
    const dto = plainToInstance(CreatePlanDto, { ...BASE_DTO });
    const errors = await validate(dto);
    expect(errors.filter((e) => e.property === 'workflowTemplate')).toHaveLength(0);
  });

  it('rejects an invalid workflowTemplate key', async () => {
    const dto = plainToInstance(CreatePlanDto, { ...BASE_DTO, workflowTemplate: 'not_a_real_template' });
    const errors = await validate(dto);
    expect(errors.filter((e) => e.property === 'workflowTemplate').length).toBeGreaterThan(0);
  });
});

describe('VisitService.createPlan() — workflowTemplate persistence', () => {
  it('persists a valid workflowTemplate on a normal (single) plan', async () => {
    const prisma = prismaForCreate();
    const svc = makeVisitService(prisma);
    await svc.createPlan({ ...BASE_DTO, workflowTemplate: 'bring_customer' } as any, MANAGER_USER);
    expect(prisma.visitPlan.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ workflowTemplate: 'bring_customer' }) }),
    );
  });

  // Changed 2026-12-15 (owner: "category must be required"): an omitted workflowTemplate used to be
  // passed through as undefined and the plan created with none; now the plan is refused, unwritten.
  it('omitted workflowTemplate: the plan is refused and nothing is written', async () => {
    const prisma = prismaForCreate();
    const svc = makeVisitService(prisma);
    await expect(svc.createPlan({ ...BASE_DTO } as any, MANAGER_USER)).rejects.toThrow('Choose the category of the plan');
    await expect(svc.createPlan({ ...BASE_DTO, workflowTemplate: '' } as any, MANAGER_USER)).rejects.toThrow('Choose the category of the plan');
    expect(prisma.visitPlan.create).not.toHaveBeenCalled();
    expect(prisma.visitPlan.createMany).not.toHaveBeenCalled();
  });

  it('recurring plan creation persists the selected workflowTemplate on every generated date', async () => {
    const prisma = prismaForCreate();
    const svc = makeVisitService(prisma);
    await svc.createPlan({
      ...BASE_DTO,
      isRecurring: true,
      recurringFreq: 'weekly',
      recurringUntil: '2026-09-03',
      workflowTemplate: 'training',
    } as any, MANAGER_USER);
    expect(prisma.visitPlan.createMany).toHaveBeenCalled();
    const rows = prisma.visitPlan.createMany.mock.calls[0][0].data as any[];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.workflowTemplate).toBe('training');
  });
});

describe('VisitWorkflowService.listTemplates() — new GET /visits/workflow-templates source', () => {
  it('returns all six existing templates as {key,label} pairs, sourced from WORKFLOW_TEMPLATES', () => {
    const svc = makeWorkflowService({} as any);
    const list = svc.listTemplates();
    expect(list).toEqual(expect.arrayContaining([
      { key: 'routine_visit', label: 'Visit Agency' }, // #visit-agency-redesign — renamed from "Routine Visit"
      { key: 'onboarding', label: 'New Agency Onboarding' },
      { key: 'call_followup', label: 'Call Follow-up' },
      { key: 'call_appointment', label: 'Call / Text' }, // #call-text-redesign — renamed from "Call Appointment"
      { key: 'bring_customer', label: 'Bring Customer' },
      { key: 'training', label: 'Training / Event' },
    ]));
    expect(list).toHaveLength(6);
  });
});

describe('templateFor() precedence (via VisitWorkflowService.progress) — explicit workflowTemplate still wins over actionType inference', () => {
  it('an explicit workflowTemplate overrides what actionType would otherwise infer', async () => {
    // actionType alone would infer 'bring_customer' (matches /bring.*customer/), but an explicit
    // workflowTemplate is set — templateFor()'s first check must still short-circuit to it.
    const plan = {
      id: 'vp-1',
      actionType: 'Bring customer to see the unit',
      workflowTemplate: 'training',
      checklist: {}, workflowSteps: {}, outcome: null, nextActionType: null,
      checkin: null, report: null,
    };
    const prisma = {
      visitPlan: { findUnique: jest.fn().mockResolvedValue(plan) },
      conversationLog: { count: jest.fn().mockResolvedValue(0) },
    } as any;
    const svc = makeWorkflowService(prisma);
    const result = await svc.progress('vp-1');
    expect(result.template).toBe('training');
    expect(result.templateLabel).toBe('Training / Event');
  });

  it('unchanged: a null workflowTemplate still falls back to actionType-based inference (routine_visit default)', async () => {
    const plan = {
      id: 'vp-2',
      actionType: null,
      workflowTemplate: null,
      checklist: {}, workflowSteps: {}, outcome: null, nextActionType: null,
      checkin: null, report: null,
    };
    const prisma = {
      visitPlan: { findUnique: jest.fn().mockResolvedValue(plan) },
      conversationLog: { count: jest.fn().mockResolvedValue(0) },
    } as any;
    const svc = makeWorkflowService(prisma);
    const result = await svc.progress('vp-2');
    expect(result.template).toBe('routine_visit');
  });
});
