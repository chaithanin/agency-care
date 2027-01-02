import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { AgencyMatrixService } from '../../src/agency-matrix/agency-matrix.service';

/**
 * #visit-agency-redesign — the legacy 3-point Matrix pre-plan gate (Ads / Promotion / Open-Close)
 * must NOT block the new template-driven plan flow.
 *
 * Production blocker: `upsertMark()` gated EVERY `activityType === 'plan'` on a pre-check when no
 * `preCheck` payload was present. The redesigned flow posts `activityType='plan'` +
 * `workflowTemplate=<template>` with NO preCheck (its details are owned by the Plan stage now), so
 * the backend rejected it with "Complete the pre-plan check first — Ads, Promotion and Open / Close"
 * while the frontend pre-check UI had already been removed.
 *
 * Fix (agency-matrix.service.ts): the gate now runs only for `activityType === 'plan' &&
 * !body.workflowTemplate`. A template-driven plan bypasses the obsolete gate; a legacy plan without
 * a template still requires it. The change only decides whether the gate runs — the chosen template
 * is still validated downstream by syncVisitPlan()/the workflow (covered by sync-visit-plan.spec.ts).
 *
 * Convention (same as sync-visit-plan.spec.ts / test/deals/salesperson-or.spec.ts): instantiate the
 * service with a mocked PrismaService, reach privates via (svc as any). resolveEmployeeId (auth/
 * employee resolution — not under test) is stubbed; syncVisitPlan (proven elsewhere) is spied so the
 * test asserts it receives the selected template without re-exercising the full create path.
 */

const PRECHECK_MSG = 'Complete the pre-plan check first — Ads, Promotion and Open / Close';

const SALES = { id: 'u-1', role: 'sales', activeRole: 'sales', name: 'Sales One' } as any;
const AGENCY = 'ag-1';
const EMP = 'emp-1';
// A future date so the same-day edit lock (body.date < bkkToday, enforced for non-managers) never
// trips regardless of the wall clock — keeps the test about the pre-check gate, nothing else.
const FUTURE_DATE = '2099-01-15';

function make(prisma: any): AgencyMatrixService {
  const storage = { save: jest.fn().mockResolvedValue('http://x/photo.jpg') } as any;
  const realtime = { emitChange: jest.fn() } as any;
  return new AgencyMatrixService(prisma, storage, realtime);
}

// Minimal Prisma mock that lets upsertMark() reach and pass the gate:
//  - agency.findUnique → null  (no longer read for a mark since 2027-01-02: no activity waits for the agency's profile)
//  - agencyActivityMark.findUnique → null ⇒ no prior checked plan (legacy gate WOULD fire w/o template)
//  - agencyActivityMark.upsert → saved mark (proves the normal flow proceeded)
function prismaMock() {
  return {
    agency: { findUnique: jest.fn().mockResolvedValue(null) },
    agencyActivityMark: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({ id: 'mk-1' }),
    },
    // syncVisitPlan is spied below, but keep these present in case the spy is ever removed.
    visitPlan: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'vp-new' }),
      update: jest.fn().mockResolvedValue({}),
    },
    visitCheckin: { findFirst: jest.fn().mockResolvedValue(null) },
  } as any;
}

// Build the multipart-style body upsertMark() receives from POST /agency-matrix/mark.
function planBody(workflowTemplate?: string) {
  return {
    agencyId: AGENCY,
    employeeId: EMP,
    date: FUTURE_DATE,
    activityType: 'plan',
    status: 'planned',
    ...(workflowTemplate ? { workflowTemplate } : {}),
    // the Matrix's selector always sends Call or Text with Call / Text; required since 2026-12-15
    ...(workflowTemplate === 'call_appointment' ? { plannedCommunicationType: 'call' } : {}),
    // no preCheck — exactly what createPlanWithTemplate() sends
  };
}

function serviceWithSpies(prisma: any) {
  const svc = make(prisma);
  // Isolate auth: a Sales user's employee resolution is not what this test exercises.
  jest.spyOn(svc as any, 'resolveEmployeeId').mockResolvedValue(EMP);
  // Observe the downstream hand-off without re-running the full VisitPlan create (proven separately).
  const syncSpy = jest.spyOn(svc as any, 'syncVisitPlan').mockResolvedValue('vp-new');
  return { svc, syncSpy };
}

const upsertMark = (svc: AgencyMatrixService, user: any, body: any) =>
  (svc as any).upsertMark(user, body) as Promise<any>;

describe('#visit-agency-redesign — Matrix pre-plan gate is template-aware', () => {
  // Deterministic regardless of ambient env: the legacy gate keys off MATRIX_PLAN_PRECHECK !== 'off'.
  // Force it unset for the duration of these tests, then restore exactly what was there before.
  let savedPrecheckEnv: string | undefined;
  let savedCallFirstEnv: string | undefined;
  beforeEach(() => {
    savedPrecheckEnv = process.env.MATRIX_PLAN_PRECHECK;
    savedCallFirstEnv = process.env.MATRIX_CALL_FIRST;
    delete process.env.MATRIX_PLAN_PRECHECK; // gate ACTIVE (default production behavior)
    delete process.env.MATRIX_CALL_FIRST;    // unrelated call-first rule stays off
  });
  afterEach(() => {
    if (savedPrecheckEnv === undefined) delete process.env.MATRIX_PLAN_PRECHECK;
    else process.env.MATRIX_PLAN_PRECHECK = savedPrecheckEnv;
    if (savedCallFirstEnv === undefined) delete process.env.MATRIX_CALL_FIRST;
    else process.env.MATRIX_CALL_FIRST = savedCallFirstEnv;
    jest.restoreAllMocks();
  });

  it('Test 1 — a Visit Agency (routine_visit) template plan bypasses the old pre-check', async () => {
    const prisma = prismaMock();
    const { svc, syncSpy } = serviceWithSpies(prisma);

    const res = await upsertMark(svc, SALES, planBody('routine_visit'));

    // No "Complete the pre-plan check first" exception — the normal flow proceeded.
    expect(prisma.agencyActivityMark.upsert).toHaveBeenCalledTimes(1);
    // syncVisitPlan received the selected template (extra arg carries workflowTemplate).
    expect(syncSpy).toHaveBeenCalledWith(
      AGENCY, EMP, expect.any(Date), 'plan', 'planned',
      expect.objectContaining({ workflowTemplate: 'routine_visit' }),
    );
    expect(res).toEqual(expect.objectContaining({ visitPlanId: 'vp-new' }));
  });

  it('Test 2 — a Call / Text (call_appointment) template plan bypasses the old pre-check', async () => {
    const prisma = prismaMock();
    const { svc, syncSpy } = serviceWithSpies(prisma);

    await upsertMark(svc, SALES, planBody('call_appointment'));

    expect(prisma.agencyActivityMark.upsert).toHaveBeenCalledTimes(1);
    expect(syncSpy).toHaveBeenCalledWith(
      AGENCY, EMP, expect.any(Date), 'plan', 'planned',
      expect.objectContaining({ workflowTemplate: 'call_appointment' }),
    );
  });

  it('Test 3 — another valid template (onboarding) also bypasses the old gate (rule is template-driven, not Visit-Agency-specific)', async () => {
    const prisma = prismaMock();
    const { svc, syncSpy } = serviceWithSpies(prisma);

    await upsertMark(svc, SALES, planBody('onboarding'));

    expect(prisma.agencyActivityMark.upsert).toHaveBeenCalledTimes(1);
    expect(syncSpy).toHaveBeenCalledWith(
      AGENCY, EMP, expect.any(Date), 'plan', 'planned',
      expect.objectContaining({ workflowTemplate: 'onboarding' }),
    );
  });

  it('Test 4 — a legacy plan WITHOUT a workflowTemplate (and no preCheck) is still blocked by the pre-check', async () => {
    const prisma = prismaMock();
    const { svc } = serviceWithSpies(prisma);

    await expect(upsertMark(svc, SALES, planBody(/* no template */)))
      .rejects.toThrow(PRECHECK_MSG);
    // The gate fired BEFORE any mark was written — the legacy safety gate is intact, not deleted.
    expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled();
    // It consulted the prior-plan preCheck escape hatch (proves it took the legacy branch).
    expect(prisma.agencyActivityMark.findUnique).toHaveBeenCalled();
  });

  it('Test 5 — a non-plan legacy Matrix activity (visit) never enters the plan pre-check gate', async () => {
    const prisma = prismaMock();
    const { svc } = serviceWithSpies(prisma);

    const visitBody = { agencyId: AGENCY, employeeId: EMP, date: FUTURE_DATE, activityType: 'visit', status: 'done' };
    await upsertMark(svc, SALES, visitBody); // must not throw the pre-check error

    expect(prisma.agencyActivityMark.upsert).toHaveBeenCalledTimes(1);
    // A 'visit' never reaches the plan-only pre-check branch, so its prior-plan preCheck lookup is
    // never performed (that findUnique is exclusive to the legacy plan gate).
    expect(prisma.agencyActivityMark.findUnique).not.toHaveBeenCalled();
  });
});
