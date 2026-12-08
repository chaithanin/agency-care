import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { VisitService } from '../../src/visit/visit.service';
import { VisitWorkflowService, WORKFLOW_TEMPLATES } from '../../src/visit/visit-workflow.service';
import { SellerFollowUpService } from '../../src/seller-follow-up/seller-follow-up.service';

/**
 * #routine-visit-redesign — regression tests for the approved Routine Visit workflow redesign:
 * 6-stage structure (Plan → Check-in → Activity → Check-out → Report → Next Action), the
 * Unable-to-Check-in cancellation branch, the mandatory Activity photo, the Check-out/Report
 * reorder, Outcome invisibility, Next Action consolidation, and the updateStatus()/Complete
 * bypass restriction. Existing/other-template behavior is covered separately in
 * report-completeness.spec.ts, template-inference.spec.ts, create-plan-workflow-template.spec.ts,
 * and sync-visit-plan.spec.ts — this file is exclusively about what changed for routine_visit.
 *
 * Convention: mocked PrismaService, no DB — same pattern as the other visit/* spec files.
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

// ── A. Workflow structure ───────────────────────────────────────────────────
describe('WORKFLOW_TEMPLATES.routine_visit — structure', () => {
  it('has exactly 6 stages, in the approved order', () => {
    expect(WORKFLOW_TEMPLATES.routine_visit.steps).toEqual([
      'plan', 'checkin', 'activity', 'checkout', 'report', 'next_action',
    ]);
  });

  it('every other template is untouched (still has its original step count/keys)', () => {
    expect(WORKFLOW_TEMPLATES.onboarding.steps).toEqual(
      ['plan', 'checkin', 'company_profile', 'agreement', 'conversation', 'outcome', 'follow_up', 'checkout'],
    );
    expect(WORKFLOW_TEMPLATES.call_followup.steps).toEqual(['plan', 'call', 'conversation', 'outcome', 'next_action']);
    expect(WORKFLOW_TEMPLATES.training.steps).toEqual(['plan', 'attendance', 'training', 'evaluation', 'certificate', 'conversation', 'next_action']);
  });
});

// ── B. Plan stage ────────────────────────────────────────────────────────────
describe('routine_visit Plan stage completeness (via VisitWorkflowService.progress)', () => {
  function planFixture(overrides: Record<string, unknown> = {}) {
    return {
      id: 'vp-1', workflowTemplate: 'routine_visit', actionType: null,
      purpose: [], note: '', checklist: {}, workflowSteps: {},
      outcome: null, nextActionType: null, checkin: null, report: null,
      ...overrides,
    };
  }
  function prismaWith(plan: any) {
    return {
      visitPlan: { findUnique: jest.fn().mockResolvedValue(plan) },
      conversationLog: { count: jest.fn().mockResolvedValue(0) },
    } as any;
  }
  const planStep = (steps: { key: string; done: boolean }[]) => steps.find((s) => s.key === 'plan');

  it('Plan is NOT done with zero purpose, empty notes, and an empty checklist', async () => {
    const svc = makeWorkflowService(prismaWith(planFixture()));
    const r = await svc.progress('vp-1');
    expect(planStep(r.steps)?.done).toBe(false);
  });

  it('Plan is NOT done with only 1 of the 3 requirements met (purpose only)', async () => {
    const svc = makeWorkflowService(prismaWith(planFixture({ purpose: ['Renew Agency Agreement'] })));
    const r = await svc.progress('vp-1');
    expect(planStep(r.steps)?.done).toBe(false);
  });

  it('Plan IS done with >=1 purpose, non-empty notes, and >=1 (not all 6) checklist items', async () => {
    const svc = makeWorkflowService(prismaWith(planFixture({
      purpose: ['Renew Agency Agreement'],
      note: 'Bring the new price list and confirm the manager will be there',
      checklist: { brochure: true }, // only 1 of 6 — must be enough
    })));
    const r = await svc.progress('vp-1');
    expect(planStep(r.steps)?.done).toBe(true);
  });

  it('all six checklist items being checked is not required (already covered above) — and multiple purposes are allowed', async () => {
    const svc = makeWorkflowService(prismaWith(planFixture({
      purpose: ['Renew Agency Agreement', 'Create New Agency Agreement'],
      note: 'x',
      checklist: { brochure: true, priceList: true },
    })));
    const r = await svc.progress('vp-1');
    expect(planStep(r.steps)?.done).toBe(true);
  });

  it('other templates keep the original "plan always done" behavior, unaffected', async () => {
    const svc = makeWorkflowService(prismaWith(planFixture({ workflowTemplate: 'onboarding' })));
    const r = await svc.progress('vp-1');
    expect(planStep(r.steps)?.done).toBe(true);
  });
});

// ── C/D. Check-in and the Unable-to-Check-in / cancellation branch ─────────
describe('VisitWorkflowService.unableToCheckin() — mandatory reason, Check-in stage', () => {
  const unableToCheckin = (svc: VisitWorkflowService, id: string, reason: string) =>
    (svc as any).unableToCheckin(MANAGER_USER, id, reason) as Promise<any>;

  it('rejects an empty/whitespace-only reason', async () => {
    const svc = makeWorkflowService({} as any);
    await expect(unableToCheckin(svc, 'vp-1', '   ')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('saves the reason to checkinSkippedReason when there is no existing check-in', async () => {
    const prisma = {
      visitPlan: {
        findUnique: jest.fn().mockResolvedValue({ id: 'vp-1', checkin: null }),
        update: jest.fn().mockResolvedValue({}),
      },
      conversationLog: { count: jest.fn().mockResolvedValue(0) },
    } as any;
    const svc = makeWorkflowService(prisma);
    await unableToCheckin(svc, 'vp-1', 'Agency office closed today');
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'vp-1' },
      data: expect.objectContaining({ checkinSkippedReason: 'Agency office closed today' }),
    }));
  });

  it('refuses to apply once a check-in already exists', async () => {
    const prisma = {
      visitPlan: { findUnique: jest.fn().mockResolvedValue({ id: 'vp-1', checkin: { id: 'ci-1' } }) },
    } as any;
    const svc = makeWorkflowService(prisma);
    await expect(unableToCheckin(svc, 'vp-1', 'too late')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('VisitWorkflowService.setNextAction() — due date required + cancellation finalization for routine_visit', () => {
  function prismaWith(plan: any) {
    return {
      visitPlan: { findUnique: jest.fn().mockResolvedValue(plan), update: jest.fn().mockResolvedValue({}) },
      followUpTask: { create: jest.fn().mockResolvedValue({}) },
      conversationLog: { count: jest.fn().mockResolvedValue(0) },
      // #visit-agency-redesign — setNextAction now propagates terminal state to the Matrix mark.
      agencyActivityMark: { upsert: jest.fn().mockResolvedValue({}) },
    } as any;
  }
  const plan = (overrides: Record<string, unknown> = {}) => ({
    id: 'vp-1', workflowTemplate: 'routine_visit', actionType: null, agencyId: 'ag-1', employeeId: 'emp-1',
    planDate: new Date('2026-08-14T00:00:00.000Z'),
    agency: { name: 'Ag' }, employee: { id: 'emp-1' }, checkin: null, report: null,
    checklist: {}, workflowSteps: {}, outcome: null, nextActionType: null,
    ...overrides,
  });

  /**
   * This used to say that only Visit Agency needs a date and other templates do not. The owner asked for
   * the follow-up to be required for every report (2026-12-08), so it is now one rule for all of them.
   */
  it.each(['routine_visit', 'onboarding', 'training'])('%s: a missing due date is refused and nothing is written', async (workflowTemplate) => {
    const prisma = prismaWith(plan({ workflowTemplate }));
    prisma.sellerFollowUp = { findUnique: jest.fn().mockResolvedValue(null) };
    const none = {} as any;
    const svc = new VisitWorkflowService(prisma, none, none, none, none, new SellerFollowUpService(prisma, none, none, none, none, none));
    await expect(svc.setNextAction(MANAGER_USER, 'vp-1', 'call_again')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.visitPlan.update).not.toHaveBeenCalled();
  });

  it('completing Next Action on an Unable-to-Check-in plan (reason set, no check-in) finalizes it as cancelled', async () => {
    const prisma = prismaWith(plan({ checkinSkippedReason: 'Agency closed' }));
    const svc = makeWorkflowService(prisma);
    await svc.setNextAction(MANAGER_USER, 'vp-1', 'call_again', '2026-09-01');
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'cancelled' }),
    }));
  });

  it('#visit-agency-redesign — cancellation propagates to the Matrix: upserts a visit mark = cancelled with the reason', async () => {
    const prisma = prismaWith(plan({ checkinSkippedReason: 'Agency closed' }));
    const svc = makeWorkflowService(prisma);
    await svc.setNextAction(MANAGER_USER, 'vp-1', 'call_again', '2026-09-01');
    expect(prisma.agencyActivityMark.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ agencyId_employeeId_date_activityType: expect.objectContaining({ activityType: 'visit' }) }),
      create: expect.objectContaining({ status: 'cancelled', reason: 'Agency closed' }),
      update: expect.objectContaining({ status: 'cancelled', reason: 'Agency closed' }),
    }));
  });

  it('a checked-in-but-not-checked-out routine_visit plan completing Next Action does NOT finalize status (not fully executed yet)', async () => {
    const prisma = prismaWith(plan({ checkin: { id: 'ci-1', checkOutAt: null } }));
    const svc = makeWorkflowService(prisma);
    await svc.setNextAction(MANAGER_USER, 'vp-1', 'call_again', '2026-09-01');
    const data = prisma.visitPlan.update.mock.calls[0][0].data;
    expect(data.status).toBeUndefined();
    expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled();
  });

  /**
   * §7B says the plan becomes Done "only when the ENTIRE 6-stage workflow completes". This test
   * used to pass with a plan that had no Plan details, no Activity photo and no Report — because
   * the old code finalised on `checked out && next action set` alone, which is not what §7B says
   * and is not what the stepper shows. Both halves are asserted now, by OUTCOME rather than by
   * which update call carried the field: the finishing decision moved out of this handler (see
   * test/visit/terminal-status.spec.ts).
   */
  const fullyExecuted = {
    checkin: { id: 'ci-1', checkOutAt: new Date('2026-08-14T05:00:00.000Z'), photos: [{ phase: 'activity' }] },
    purpose: ['relationship_visit'], note: 'planning notes', checklist: { brochure: true },
    report: { summary: 'what happened', conversation: 'result / next action' },
    status: 'pending',
  };
  const statusWrites = (prisma: any) => prisma.visitPlan.update.mock.calls
    .map((c: any[]) => c[0].data.status).filter(Boolean);

  it('#visit-agency-redesign — a FULLY executed routine_visit plan is finalized as done (§7B full completion)', async () => {
    const prisma = prismaWith(plan({ ...fullyExecuted, nextActionType: 'call_again' }));
    const svc = makeWorkflowService(prisma);
    await svc.setNextAction(MANAGER_USER, 'vp-1', 'call_again', '2026-09-01');
    expect(statusWrites(prisma)).toContain('done');
  });

  it('a checked-OUT plan whose Report is still empty is NOT done — the badge would not say Completed either', async () => {
    const prisma = prismaWith(plan({ ...fullyExecuted, report: null, nextActionType: 'call_again' }));
    const svc = makeWorkflowService(prisma);
    await svc.setNextAction(MANAGER_USER, 'vp-1', 'call_again', '2026-09-01');
    expect(statusWrites(prisma)).not.toContain('done');
  });

  it('makes the follow-up in one place (SellerFollowUpService), and writes no task of its own beside it', async () => {
    const prisma = prismaWith(plan({ checkin: { id: 'ci-1' } }));
    const followUps = { check: jest.fn(async (of: unknown) => ({ of, dueAt: new Date('2026-09-01T03:00:00Z'), set: false })), place: jest.fn(), syncPlan: jest.fn() };
    const none = { log: jest.fn(), emitChange: jest.fn() } as any;
    const svc = new VisitWorkflowService(prisma, none, none, none, none, followUps as any);
    await svc.setNextAction(MANAGER_USER, 'vp-1', 'call_again', '2026-09-01', '10:00');
    expect(followUps.check).toHaveBeenCalledWith(expect.objectContaining({ type: 'visit_plan', id: 'vp-1' }), { type: 'call_again', date: '2026-09-01', time: '10:00' }, true);
    expect(followUps.place).toHaveBeenCalledTimes(1);
    expect(prisma.followUpTask.create).not.toHaveBeenCalled();
  });
});

// ── E/F. Activity photo + Check-out ordering ────────────────────────────────
describe('routine_visit Activity step (via VisitWorkflowService.progress)', () => {
  function planWithPhotos(photos: { phase: string }[]) {
    return {
      id: 'vp-1', workflowTemplate: 'routine_visit', actionType: null,
      purpose: [], note: '', checklist: {}, workflowSteps: {},
      outcome: null, nextActionType: null, report: null,
      checkin: { id: 'ci-1', checkinAt: new Date(), checkOutAt: null, photos },
    };
  }
  function prismaWith(plan: any) {
    return {
      visitPlan: { findUnique: jest.fn().mockResolvedValue(plan) },
      conversationLog: { count: jest.fn().mockResolvedValue(0) },
    } as any;
  }
  const activityStep = (steps: { key: string; done: boolean }[]) => steps.find((s) => s.key === 'activity');

  it('no photo → Activity is incomplete', async () => {
    const svc = makeWorkflowService(prismaWith(planWithPhotos([])));
    const r = await svc.progress('vp-1');
    expect(activityStep(r.steps)?.done).toBe(false);
  });

  it('one activity-phase photo is enough (covers both the camera and gallery paths, which both tag phase="activity")', async () => {
    const svc = makeWorkflowService(prismaWith(planWithPhotos([{ phase: 'activity' }])));
    const r = await svc.progress('vp-1');
    expect(activityStep(r.steps)?.done).toBe(true);
  });

  it('a photo with a different phase does not satisfy the routine_visit Activity requirement', async () => {
    const svc = makeWorkflowService(prismaWith(planWithPhotos([{ phase: 'office' }])));
    const r = await svc.progress('vp-1');
    expect(activityStep(r.steps)?.done).toBe(false);
  });
});

describe('VisitService.checkout() — Report no longer required before Check-out, for routine_visit only', () => {
  function prismaWith(visitPlan: any, photos: { phase: string }[]) {
    return {
      visitCheckin: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ci-1', employeeId: 'emp-1', checkinAt: new Date(Date.now() - 60000), checkOutAt: null,
          visitPlan, photos,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      employee: { findUnique: jest.fn().mockResolvedValue({ id: 'emp-1', userId: 'u-1' }) },
    } as any;
  }
  const SALES_USER = { id: 'u-1', role: 'sales', activeRole: 'sales' } as any;

  it('routine_visit: checkout succeeds with an Activity photo present, WITHOUT any report data', async () => {
    const prisma = prismaWith({ id: 'vp-1', workflowTemplate: 'routine_visit', actionType: null }, [{ phase: 'activity' }]);
    const svc = makeVisitService(prisma);
    await expect(svc.checkout(SALES_USER, 'ci-1')).resolves.toBeDefined();
  });

  it('routine_visit: checkout is blocked without an Activity photo, even though the (old) report gate is bypassed', async () => {
    const prisma = prismaWith({ id: 'vp-1', workflowTemplate: 'routine_visit', actionType: null }, []);
    const svc = makeVisitService(prisma);
    await expect(svc.checkout(SALES_USER, 'ci-1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('other templates keep the ORIGINAL report-before-checkout gate — checkout without report data still fails', async () => {
    const prisma = prismaWith({ id: 'vp-1', workflowTemplate: 'onboarding', actionType: null }, []);
    // no visitPlan.report select needed here — assertReportComplete() does its own findUnique;
    // wire it to report an incomplete plan so the (unchanged) legacy gate rejects the checkout.
    prisma.visitPlan = { findUnique: jest.fn().mockResolvedValue({ report: null, outcome: null, nextActionType: null }) };
    prisma.conversationLog = { count: jest.fn().mockResolvedValue(0) };
    const svc = makeVisitService(prisma);
    await expect(svc.checkout(SALES_USER, 'ci-1')).rejects.toBeInstanceOf(BadRequestException);
  });
});

// ── G. Report ────────────────────────────────────────────────────────────────
describe('VisitService.submitReport() — routine_visit-specific mandatory fields, evaluated at save time', () => {
  function prismaFor(plan: any) {
    return {
      visitPlan: { findUnique: jest.fn().mockResolvedValue(plan) },
      visitReport: { upsert: jest.fn().mockResolvedValue({}) },
    } as any;
  }
  const plan = (overrides: Record<string, unknown> = {}) => ({
    id: 'vp-1', workflowTemplate: 'routine_visit', actionType: null, employeeId: 'emp-1', ...overrides,
  });
  const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as any;

  it('rejects a routine_visit report missing Discussion/Summary and Result/Next Action', async () => {
    const svc = makeVisitService(prismaFor(plan()));
    await expect(svc.submitReport(MGR, 'vp-1', { purposes: [] } as any)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'REPORT_INCOMPLETE', missing: ['Discussion / Summary', 'Result / Next Action'] }),
    });
  });

  it('accepts a routine_visit report with both mandatory fields present', async () => {
    const svc = makeVisitService(prismaFor(plan()));
    await expect(svc.submitReport(MGR, 'vp-1', {
      purposes: [], summary: 'Met the manager', conversation: 'Agreed to renew next month',
    } as any)).resolves.toBeDefined();
  });

  it('other templates are unaffected — no mandatory-field validation at save time (unchanged)', async () => {
    const svc = makeVisitService(prismaFor(plan({ workflowTemplate: 'onboarding' })));
    await expect(svc.submitReport(MGR, 'vp-1', { purposes: [] } as any)).resolves.toBeDefined();
  });
});

describe('routine_visit report-gate relabeling (reportStatus) — Outcome dropped, Conversation renamed', () => {
  function prismaWith(plan: any) {
    return {
      visitPlan: { findUnique: jest.fn().mockResolvedValue(plan) },
      conversationLog: { count: jest.fn().mockResolvedValue(0) },
    } as any;
  }

  it('a routine_visit plan with summary+conversation+nextActionType but NO outcome is reported complete (Outcome not required)', async () => {
    const svc = makeVisitService(prismaWith({
      workflowTemplate: 'routine_visit', actionType: null,
      report: { summary: 'x', conversation: 'y' }, outcome: null, nextActionType: 'call_again',
    }));
    const st = await svc.reportStatus('vp-1');
    expect(st.complete).toBe(true);
    expect(st.items.some((i) => i.key === 'result')).toBe(false);
  });

  it('the "conversation" item is relabeled "Result / Next Action" for routine_visit', async () => {
    const svc = makeVisitService(prismaWith({
      workflowTemplate: 'routine_visit', actionType: null,
      report: { summary: 'x', conversation: '' }, outcome: null, nextActionType: null,
    }));
    const st = await svc.reportStatus('vp-1');
    expect(st.missing).toContain('Result / Next Action');
    expect(st.missing).not.toContain('Conversation');
  });
});

describe('routine_visit Manager KPI — Outcome not required for "complete" (complianceKpi)', () => {
  it('a routine_visit plan with summary+nextActionType but no outcome still counts as complete', async () => {
    const plan = { id: 'vp-1', workflowTemplate: 'routine_visit', actionType: null, report: { summary: 'x', conversation: 'y' }, outcome: null, nextActionType: 'call_again', checkin: { id: 'ci-1' } };
    const prisma = {
      visitPlan: { findMany: jest.fn().mockResolvedValue([plan]), count: jest.fn().mockResolvedValue(0) },
      employee: { findMany: jest.fn().mockResolvedValue([]) },
    } as any;
    const svc = makeVisitService(prisma);
    const result = await svc.complianceKpi(MANAGER_USER);
    expect(result.completed).toBe(1);
  });
});

// ── Bypass protection ────────────────────────────────────────────────────────
describe('VisitService.updateStatus() — Complete/status bypass restricted for routine_visit only', () => {
  function prismaFor(plan: any) {
    return {
      visitPlan: { findUnique: jest.fn().mockResolvedValue(plan), update: jest.fn().mockResolvedValue({}) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    } as any;
  }
  const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as any;

  it('rejects any status change for a routine_visit plan, including "done"', async () => {
    const svc = makeVisitService(prismaFor({ id: 'vp-1', workflowTemplate: 'routine_visit', actionType: null }));
    await expect(svc.updateStatus(MGR, 'vp-1', { status: 'done' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects "cancelled" too — cancellation must go through the dedicated Unable-to-Check-in flow', async () => {
    const svc = makeVisitService(prismaFor({ id: 'vp-1', workflowTemplate: 'routine_visit', actionType: null }));
    await expect(svc.updateStatus(MGR, 'vp-1', { status: 'cancelled' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  /**
   * FR07 (2026-10-13). This used to assert that "other templates keep the original, unrestricted
   * behaviour" - and unrestricted meant a meeting could be marked `done` with nothing written
   * about it, which is the plainest breach of "a meeting cannot become Completed until its required
   * report is submitted". Only `done` is gated; cancelling and postponing are not completions.
   */
  function prismaForGate(plan: any, report: any, outcome: string | null = null) {
    return {
      visitPlan: {
        findUnique: jest.fn().mockResolvedValue({ ...plan, outcome, report, checkin: null, workPhotos: [] }),
        update: jest.fn().mockResolvedValue({}),
      },
      conversationLog: { count: jest.fn().mockResolvedValue(0) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    } as any;
  }
  const onboarding = { id: 'vp-1', workflowTemplate: 'onboarding', actionType: null, note: null, nextActionType: null };

  it('a report-gated template cannot be marked done with an empty report', async () => {
    const svc = makeVisitService(prismaForGate(onboarding, null));
    await expect(svc.updateStatus(MGR, 'vp-1', { status: 'done' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('and the refusal names the fields that are missing', async () => {
    const svc = makeVisitService(prismaForGate(onboarding, null));
    await svc.updateStatus(MGR, 'vp-1', { status: 'done' } as any).then(
      () => { throw new Error('should have been refused'); },
      (e: any) => {
        expect(e.response.code).toBe('REPORT_INCOMPLETE');
        expect(e.response.missing).toEqual(expect.arrayContaining(['Meeting Summary', 'Result (Outcome)', 'Next Action']));
      },
    );
  });

  it('it goes through once the report is complete', async () => {
    const prisma = prismaForGate(
      { ...onboarding, nextActionType: 'follow_up' },
      { summary: 'Met the owner', conversation: 'Agreed next steps' },
      'success',
    );
    const svc = makeVisitService(prisma);
    await expect(svc.updateStatus(MGR, 'vp-1', { status: 'done' } as any)).resolves.toBeDefined();
  });

  it('cancelling is not a completion and is not held for a report', async () => {
    const svc = makeVisitService(prismaForGate(onboarding, null));
    await expect(svc.updateStatus(MGR, 'vp-1', { status: 'cancelled' } as any)).resolves.toBeDefined();
  });
});

// ── #visit-agency-redesign — Done-timing (§7B): check-in must NOT finalize a Visit Agency plan ──
describe('VisitService.checkin() — status timing per template', () => {
  const SALES = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as any; // elevated → acts on behalf
  function prismaForCheckin(planTemplate: string | null) {
    return {
      employee: { findUnique: jest.fn().mockResolvedValue(null) }, // manager, no own employee → acts on plan owner
      visitPlan: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'vp-1', employeeId: 'emp-1', workflowTemplate: planTemplate, actionType: null,
          agency: { id: 'ag-1', latitude: null, longitude: null }, checkin: null,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      visitCheckin: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'ci-1' }) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
    } as any;
  }

  it('Visit Agency: check-in does NOT set status=done (status stays pending until full completion)', async () => {
    const prisma = prismaForCheckin('routine_visit');
    const svc = makeVisitService(prisma);
    await svc.checkin(SALES, 'vp-1', {} as any);
    expect(prisma.visitPlan.update).not.toHaveBeenCalled();
  });

  /**
   * FR07 (2026-10-13). This used to assert "check-in still sets status=done (unchanged)" for the
   * other templates. Arriving is not the end of a meeting, and marking it Completed there meant the
   * report could never be required of it afterwards. These four now stay live until their report is
   * in; Call / Text is finalised by its own Next Action action.
   */
  it('a report-gated template: check-in does NOT complete the plan', async () => {
    for (const tpl of ['onboarding', 'bring_customer', 'call_followup', 'training']) {
      const prisma = prismaForCheckin(tpl);
      const svc = makeVisitService(prisma);
      await svc.checkin(SALES, 'vp-1', {} as any);
      expect(prisma.visitPlan.update).not.toHaveBeenCalled();
    }
  });

  it('Call / Text is left exactly as it was - check-in still completes it', async () => {
    // Deliberately out of scope here. Its template has no Check-in stage, so this path is not part
    // of the Call / Text flow, and the report is gated in `callTextNextAction`, the one action that
    // can finish it. Pinned so the omission is a decision on the record rather than an oversight.

    const prisma = prismaForCheckin('call_appointment');
    const svc = makeVisitService(prisma);
    await svc.checkin(SALES, 'vp-1', {} as any);
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'done' }),
    }));
  });
});

// ── #visit-agency-redesign — Cancel Plan (§5,§6): reason-gated cancellation before check-in ──
describe('VisitService.cancelPlan() — cancel a planned visit before check-in', () => {
  const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as any;
  function prismaFor(plan: any) {
    return {
      visitPlan: { findUnique: jest.fn().mockResolvedValue(plan), update: jest.fn().mockResolvedValue({ ...plan, status: 'cancelled' }), delete: jest.fn() },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      agencyActivityMark: { upsert: jest.fn().mockResolvedValue({}) },
    } as any;
  }
  const plan = (overrides: Record<string, unknown> = {}) => ({
    id: 'vp-1', employeeId: 'emp-1', agencyId: 'ag-1', planDate: new Date('2026-08-14T00:00:00.000Z'),
    status: 'pending', workflowTemplate: 'routine_visit', actionType: null,
    agency: {}, employee: {}, checkin: null, report: null, workPhotos: [], ...overrides,
  });

  it('requires a non-whitespace reason', async () => {
    const svc = makeVisitService(prismaFor(plan()));
    await expect(svc.cancelPlan(MGR, 'vp-1', '   ')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('is not allowed once the plan is already checked in', async () => {
    const svc = makeVisitService(prismaFor(plan({ checkin: { id: 'ci-1' } })));
    await expect(svc.cancelPlan(MGR, 'vp-1', 'no longer needed')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('preserves the record as cancelled (never deletes) and stores the reason', async () => {
    const prisma = prismaFor(plan());
    const svc = makeVisitService(prisma);
    await svc.cancelPlan(MGR, 'vp-1', 'plan no longer needed');
    expect(prisma.visitPlan.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'cancelled', checkinSkippedReason: 'plan no longer needed' }),
    }));
    expect(prisma.visitPlan.delete).not.toHaveBeenCalled();
  });

  it('marks the Matrix Plan (P) cell ✕ with the reason', async () => {
    const prisma = prismaFor(plan());
    const svc = makeVisitService(prisma);
    await svc.cancelPlan(MGR, 'vp-1', 'agency requested reschedule');
    expect(prisma.agencyActivityMark.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ agencyId_employeeId_date_activityType: expect.objectContaining({ activityType: 'plan' }) }),
      create: expect.objectContaining({ status: 'cancelled', reason: 'agency requested reschedule' }),
      update: expect.objectContaining({ status: 'cancelled', reason: 'agency requested reschedule' }),
    }));
  });

  it('rejects cancelling an already-cancelled plan', async () => {
    const svc = makeVisitService(prismaFor(plan({ status: 'cancelled' })));
    await expect(svc.cancelPlan(MGR, 'vp-1', 'again')).rejects.toBeInstanceOf(BadRequestException);
  });
});

// ── #visit-agency-redesign — check-out alone does NOT finalize the visit (§8) ──
describe('VisitService.checkout() — does not set VisitPlan.status=done for Visit Agency', () => {
  const SALES = { id: 'u-1', role: 'sales', activeRole: 'sales' } as any;
  it('checkout sets only checkOutAt on the check-in row, never VisitPlan.status=done (that waits for final Next Action)', async () => {
    const prisma = {
      visitCheckin: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'ci-1', employeeId: 'emp-1', checkinAt: new Date(Date.now() - 60000), checkOutAt: null,
          visitPlan: { id: 'vp-1', workflowTemplate: 'routine_visit', actionType: null }, photos: [{ phase: 'activity' }],
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      employee: { findUnique: jest.fn().mockResolvedValue({ id: 'emp-1', userId: 'u-1' }) },
      visitPlan: { update: jest.fn() },
    } as any;
    const svc = makeVisitService(prisma);
    await svc.checkout(SALES, 'ci-1');
    // only the checkin row is updated (checkOutAt); the plan's status is untouched
    expect(prisma.visitCheckin.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ checkOutAt: expect.any(Date) }) }));
    expect(prisma.visitPlan.update).not.toHaveBeenCalled();
  });
});

// ── #visit-agency-redesign — Plan-cell milestone (§7A): P cell ✓ only when Plan stage completes ──
describe('VisitService.updatePlanInfo() — Matrix Plan-cell completion', () => {
  const MGR = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as any;
  function prismaFor(updated: any) {
    const plan = { id: 'vp-1', employeeId: 'emp-1', agencyId: 'ag-1', planDate: new Date('2026-08-14T00:00:00.000Z'), workflowTemplate: 'routine_visit', actionType: null, agency: {}, employee: {}, checkin: null, report: null, workPhotos: [] };
    return {
      visitPlan: { findUnique: jest.fn().mockResolvedValue(plan), update: jest.fn().mockResolvedValue(updated) },
      agencyActivityMark: { upsert: jest.fn().mockResolvedValue({}) },
    } as any;
  }
  const updated = (overrides: Record<string, unknown> = {}) => ({
    id: 'vp-1', employeeId: 'emp-1', agencyId: 'ag-1', planDate: new Date('2026-08-14T00:00:00.000Z'),
    workflowTemplate: 'routine_visit', actionType: null,
    purpose: ['Renew Agency Agreement'], note: 'bring the price list', checklist: { brochure: true },
    ...overrides,
  });

  it('marks the Matrix Plan (P) cell done when Plan stage is complete (purpose≥1 + notes + checklist≥1)', async () => {
    const prisma = prismaFor(updated());
    const svc = makeVisitService(prisma);
    await svc.updatePlanInfo(MGR, 'vp-1', { purpose: ['Renew Agency Agreement'], note: 'bring the price list' });
    expect(prisma.agencyActivityMark.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ agencyId_employeeId_date_activityType: expect.objectContaining({ activityType: 'plan' }) }),
      update: expect.objectContaining({ status: 'done' }),
    }));
  });

  it('does NOT mark the Plan cell done when the Plan stage is incomplete (no checklist item)', async () => {
    const prisma = prismaFor(updated({ checklist: {} }));
    const svc = makeVisitService(prisma);
    await svc.updatePlanInfo(MGR, 'vp-1', { purpose: ['Renew Agency Agreement'], note: 'bring the price list' });
    expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled();
  });

  it('does NOT mark the Plan cell done when Planning Notes are whitespace-only', async () => {
    const prisma = prismaFor(updated({ note: '   ' }));
    const svc = makeVisitService(prisma);
    await svc.updatePlanInfo(MGR, 'vp-1', { purpose: ['Renew Agency Agreement'], note: '   ' });
    expect(prisma.agencyActivityMark.upsert).not.toHaveBeenCalled();
  });
});
