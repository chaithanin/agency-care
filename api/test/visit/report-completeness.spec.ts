import 'reflect-metadata';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { VisitService } from '../../src/visit/visit.service';

/**
 * #PHASE3-maintenance — regression coverage for the EXISTING (pre-Phase-3C) visit-report
 * completeness behavior: reportStatus(), assertReportComplete(), pendingReports(),
 * checkPendingReports(), complianceKpi()'s isComplete() helper.
 *
 * Scope: locks down current production behavior only. Does NOT make anything template-aware,
 * does NOT change any business rule, does NOT touch workflowTemplate/templateFor()/Phase 3A/3B.
 * Two confirmed pre-existing inconsistencies are captured as-is (not fixed) — see the tests
 * marked "documents known inconsistency" below and the completion report.
 *
 * Convention: instantiate VisitService with a mocked PrismaService (no DB) — same pattern as
 * test/deals/salesperson-or.spec.ts / test/agency-matrix/sync-visit-plan.spec.ts /
 * test/visit/create-plan-workflow-template.spec.ts.
 */

function makeVisitService(prisma: any): VisitService {
  const config = { get: (_key: string, def: any) => def } as any;
  const storage = {} as any;
  const realtime = { emitChange: jest.fn() } as any;
  return new VisitService(prisma, config, storage, realtime);
}

const MANAGER_USER = { id: 'u-mgr', role: 'manager', activeRole: 'manager' } as any;

// static readonly is TS-only — safe to override/restore at runtime for these tests.
function withStatic<T extends string>(key: T, value: any, fn: () => Promise<void> | void) {
  const original = (VisitService as any)[key];
  (VisitService as any)[key] = value;
  return Promise.resolve(fn()).finally(() => {
    (VisitService as any)[key] = original;
  });
}

// #routine-visit-redesign — these fixtures now explicitly set workflowTemplate: 'onboarding'
// (any non-routine_visit template) so they keep testing the ORIGINAL, unchanged 4-item gate.
// Without an explicit template, templateFor() defaults to 'routine_visit', which now has its own
// gate behavior (Outcome dropped, "Conversation" relabeled "Result / Next Action") — see the new
// describe block below for that. This is an update to existing tests per the approved spec, not a
// weakening of coverage: the legacy 4-item gate is still fully exercised, just against a template
// it still genuinely applies to.
describe('VisitService.reportStatus() — current 4-item mandatory gate (non-routine_visit templates)', () => {
  function prismaWith(plan: any, convCount = 0) {
    return {
      visitPlan: { findUnique: jest.fn().mockResolvedValue(plan) },
      conversationLog: { count: jest.fn().mockResolvedValue(convCount) },
    } as any;
  }

  it('all 4 items present → complete=true, missing=[]', async () => {
    const svc = makeVisitService(prismaWith({
      workflowTemplate: 'onboarding',
      report: { summary: 'met the owner', conversation: 'discussed pricing' },
      outcome: 'success',
      nextActionType: 'call_again',
    }));
    const st = await svc.reportStatus('vp-1');
    expect(st.complete).toBe(true);
    expect(st.missing).toEqual([]);
  });

  it('missing summary is reported with the exact label "Meeting Summary"', async () => {
    const svc = makeVisitService(prismaWith({
      report: { summary: '', conversation: 'discussed pricing' },
      outcome: 'success',
      nextActionType: 'call_again',
    }));
    const st = await svc.reportStatus('vp-1');
    expect(st.complete).toBe(false);
    expect(st.missing).toEqual(['Meeting Summary']);
  });

  it('missing outcome is reported with the exact label "Result (Outcome)"', async () => {
    const svc = makeVisitService(prismaWith({
      workflowTemplate: 'onboarding',
      report: { summary: 'met the owner', conversation: 'discussed pricing' },
      outcome: null,
      nextActionType: 'call_again',
    }));
    const st = await svc.reportStatus('vp-1');
    expect(st.missing).toEqual(['Result (Outcome)']);
  });

  it('missing nextActionType is reported with the exact label "Next Action"', async () => {
    const svc = makeVisitService(prismaWith({
      workflowTemplate: 'onboarding',
      report: { summary: 'met the owner', conversation: 'discussed pricing' },
      outcome: 'success',
      nextActionType: null,
    }));
    const st = await svc.reportStatus('vp-1');
    expect(st.missing).toEqual(['Next Action']);
  });

  it('conversation passes via a ConversationLog row even when report.conversation is blank', async () => {
    const svc = makeVisitService(prismaWith({
      workflowTemplate: 'onboarding',
      report: { summary: 'met the owner', conversation: '' },
      outcome: 'success',
      nextActionType: 'call_again',
    }, /* convCount */ 2));
    const st = await svc.reportStatus('vp-1');
    expect(st.complete).toBe(true);
  });

  it('conversation is missing when report.conversation is blank AND there are zero ConversationLog rows', async () => {
    const svc = makeVisitService(prismaWith({
      workflowTemplate: 'onboarding',
      report: { summary: 'met the owner', conversation: '  ' },
      outcome: 'success',
      nextActionType: 'call_again',
    }, /* convCount */ 0));
    const st = await svc.reportStatus('vp-1');
    expect(st.missing).toEqual(['Conversation']);
  });

  it('a plan with no report row at all reports all applicable items missing, not a crash', async () => {
    const svc = makeVisitService(prismaWith({ workflowTemplate: 'onboarding', report: null, outcome: null, nextActionType: null }, 0));
    const st = await svc.reportStatus('vp-1');
    expect(st.missing).toEqual(['Meeting Summary', 'Conversation', 'Result (Outcome)', 'Next Action']);
    expect(st.complete).toBe(false);
  });

  it('throws NotFoundException when the plan does not exist', async () => {
    const svc = makeVisitService(prismaWith(null));
    await expect(svc.reportStatus('missing-id')).rejects.toThrow(NotFoundException);
  });

  it('`enforced` reflects the current REPORT_GATE_ON kill-switch value', async () => {
    await withStatic('REPORT_GATE_ON', false, async () => {
      const svc = makeVisitService(prismaWith({ workflowTemplate: 'onboarding', report: null, outcome: null, nextActionType: null }, 0));
      const st = await svc.reportStatus('vp-1');
      expect(st.enforced).toBe(false);
      // even when not enforced, reportStatus() still computes and reports what's missing —
      // only assertReportComplete() (the checkout gate) treats the kill-switch as a bypass.
      expect(st.complete).toBe(false);
    });
  });
});

describe('VisitService.assertReportComplete() (private, the actual checkout gate)', () => {
  const assertReportComplete = (svc: VisitService, planId: string) => (svc as any).assertReportComplete(planId) as Promise<void>;

  it('resolves without throwing when the report is complete', async () => {
    const prisma = {
      visitPlan: { findUnique: jest.fn().mockResolvedValue({
        workflowTemplate: 'onboarding',
        report: { summary: 'x', conversation: 'y' }, outcome: 'success', nextActionType: 'call_again',
      }) },
      conversationLog: { count: jest.fn().mockResolvedValue(0) },
    } as any;
    const svc = makeVisitService(prisma);
    await expect(assertReportComplete(svc, 'vp-1')).resolves.toBeUndefined();
  });

  it('throws BadRequestException with code REPORT_INCOMPLETE and the missing list when incomplete', async () => {
    const prisma = {
      visitPlan: { findUnique: jest.fn().mockResolvedValue({ workflowTemplate: 'onboarding', report: null, outcome: null, nextActionType: null }) },
      conversationLog: { count: jest.fn().mockResolvedValue(0) },
    } as any;
    const svc = makeVisitService(prisma);
    await expect(assertReportComplete(svc, 'vp-1')).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'REPORT_INCOMPLETE',
        missing: ['Meeting Summary', 'Conversation', 'Result (Outcome)', 'Next Action'],
      }),
    });
  });

  it('when REPORT_GATE_ON is false, does not throw AND does not even query the plan (short-circuits before reportStatus())', async () => {
    await withStatic('REPORT_GATE_ON', false, async () => {
      const prisma = {
        visitPlan: { findUnique: jest.fn().mockResolvedValue({ workflowTemplate: 'onboarding', report: null, outcome: null, nextActionType: null }) },
        conversationLog: { count: jest.fn().mockResolvedValue(0) },
      } as any;
      const svc = makeVisitService(prisma);
      await expect(assertReportComplete(svc, 'vp-1')).resolves.toBeUndefined();
      expect(prisma.visitPlan.findUnique).not.toHaveBeenCalled();
    });
  });
});

// #routine-visit-redesign — plan fixtures below explicitly use workflowTemplate: 'onboarding'
// (any non-routine_visit template) for the same reason as the reportStatus() block above.
describe('VisitService.pendingReports() — incomplete-plan list for an employee', () => {
  function prismaWith(plans: any[], convCounts: Record<string, number> = {}) {
    return {
      visitPlan: { findMany: jest.fn().mockResolvedValue(plans) },
      conversationLog: {
        groupBy: jest.fn().mockResolvedValue(
          Object.entries(convCounts).map(([visitPlanId, count]) => ({ visitPlanId, _count: { _all: count } })),
        ),
      },
    } as any;
  }

  it('returns [] when the employee has no matching plans', async () => {
    const svc = makeVisitService(prismaWith([]));
    expect(await svc.pendingReports('emp-1')).toEqual([]);
  });

  it('a fully-complete plan is EXCLUDED from the result (only incomplete plans are returned)', async () => {
    const plan = { id: 'vp-1', workflowTemplate: 'onboarding', report: { summary: 'x', conversation: 'y' }, outcome: 'success', nextActionType: 'call_again', agency: { name: 'Ag' }, planDate: new Date('2026-08-01') };
    const svc = makeVisitService(prismaWith([plan]));
    expect(await svc.pendingReports('emp-1')).toEqual([]);
  });

  it('a plan missing only the summary is included with missing=["Meeting Summary"]', async () => {
    const plan = { id: 'vp-1', workflowTemplate: 'onboarding', report: { summary: '', conversation: 'y' }, outcome: 'success', nextActionType: 'call_again', agency: { name: 'Ag' }, planDate: new Date('2026-08-01') };
    const svc = makeVisitService(prismaWith([plan]));
    const pending = await svc.pendingReports('emp-1');
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ planId: 'vp-1', agency: 'Ag', missing: ['Meeting Summary'] });
  });

  it('documents known inconsistency: pendingReports() labels the outcome gap "Result", NOT "Result (Outcome)" like reportStatus() does (non-routine_visit templates only)', async () => {
    const plan = { id: 'vp-1', workflowTemplate: 'onboarding', report: { summary: 'x', conversation: 'y' }, outcome: null, nextActionType: 'call_again', agency: { name: 'Ag' }, planDate: new Date('2026-08-01') };
    const svc = makeVisitService(prismaWith([plan]));
    const pending = await svc.pendingReports('emp-1');
    expect(pending[0].missing).toEqual(['Result']);
  });

  it('conversation counted complete via ConversationLog groupBy even when report.conversation is blank', async () => {
    const plan = { id: 'vp-1', workflowTemplate: 'onboarding', report: { summary: 'x', conversation: '' }, outcome: 'success', nextActionType: 'call_again', agency: { name: 'Ag' }, planDate: new Date('2026-08-01') };
    const svc = makeVisitService(prismaWith([plan], { 'vp-1': 3 }));
    const pending = await svc.pendingReports('emp-1');
    expect(pending).toEqual([]);
  });

  it('the query excludes cancelled/rescheduled plans and requires a check-in — exact where clause', async () => {
    const prisma = prismaWith([]);
    const svc = makeVisitService(prisma);
    await svc.pendingReports('emp-1', 7);
    const where = prisma.visitPlan.findMany.mock.calls[0][0].where;
    expect(where.employeeId).toBe('emp-1');
    expect(where.checkin).toEqual({ isNot: null });
    expect(where.status).toEqual({ notIn: ['cancelled', 'rescheduled'] });
    expect(where.planDate.gte).toBeInstanceOf(Date);
  });
});

describe('VisitService.checkPendingReports() (private) — plan-creation warning/block gate', () => {
  const checkPendingReports = (svc: VisitService, employeeId: string) => (svc as any).checkPendingReports(employeeId) as Promise<any>;

  it('mode="off" short-circuits before even looking up the employee', async () => {
    await withStatic('PLAN_GATE_MODE', 'off', async () => {
      const prisma = { employee: { findUnique: jest.fn() }, visitPlan: { findMany: jest.fn() } } as any;
      const svc = makeVisitService(prisma);
      expect(await checkPendingReports(svc, 'emp-1')).toBeNull();
      expect(prisma.employee.findUnique).not.toHaveBeenCalled();
    });
  });

  it('a "businessman" (plan-exempt position) always returns null, even in "block" mode, without calling pendingReports()', async () => {
    await withStatic('PLAN_GATE_MODE', 'block', async () => {
      const prisma = { employee: { findUnique: jest.fn().mockResolvedValue({ position: 'businessman' }) } } as any;
      const svc = makeVisitService(prisma);
      const spy = jest.spyOn(svc, 'pendingReports');
      expect(await checkPendingReports(svc, 'emp-1')).toBeNull();
      expect(spy).not.toHaveBeenCalled();
    });
  });

  it('mode="warn" (default) with pending reports returns a soft-warning payload, does not throw', async () => {
    await withStatic('PLAN_GATE_MODE', 'warn', async () => {
      const prisma = { employee: { findUnique: jest.fn().mockResolvedValue({ position: 'sales' }) } } as any;
      const svc = makeVisitService(prisma);
      jest.spyOn(svc, 'pendingReports').mockResolvedValue([{ planId: 'vp-1', agency: 'Ag', planDate: new Date(), missing: ['Meeting Summary'] }] as any);
      const result = await checkPendingReports(svc, 'emp-1');
      expect(result).toMatchObject({ code: 'PENDING_REPORTS' });
    });
  });

  it('mode="block" with pending reports throws, with the message suffix "before creating a new plan."', async () => {
    await withStatic('PLAN_GATE_MODE', 'block', async () => {
      const prisma = { employee: { findUnique: jest.fn().mockResolvedValue({ position: 'sales' }) } } as any;
      const svc = makeVisitService(prisma);
      jest.spyOn(svc, 'pendingReports').mockResolvedValue([{ planId: 'vp-1', agency: 'Ag', planDate: new Date(), missing: ['Meeting Summary'] }] as any);
      await expect(checkPendingReports(svc, 'emp-1')).rejects.toBeInstanceOf(BadRequestException);
      await expect(checkPendingReports(svc, 'emp-1')).rejects.toMatchObject({
        response: expect.objectContaining({ message: expect.stringContaining('before creating a new plan.') }),
      });
    });
  });

  it('no pending reports → returns null regardless of mode', async () => {
    await withStatic('PLAN_GATE_MODE', 'warn', async () => {
      const prisma = { employee: { findUnique: jest.fn().mockResolvedValue({ position: 'sales' }) } } as any;
      const svc = makeVisitService(prisma);
      jest.spyOn(svc, 'pendingReports').mockResolvedValue([]);
      expect(await checkPendingReports(svc, 'emp-1')).toBeNull();
    });
  });
});

describe('VisitService.complianceKpi() — dashboard KPI\'s isComplete() helper', () => {
  function prismaFor(todayPlans: any[]) {
    return {
      visitPlan: {
        findMany: jest.fn().mockResolvedValue(todayPlans),
        count: jest.fn().mockResolvedValue(0),
      },
      employee: { findMany: jest.fn().mockResolvedValue([]) },
    } as any;
  }

  it('documents known inconsistency: a plan missing Conversation (but with summary+outcome+nextActionType) is counted COMPLETE here, unlike reportStatus()/pendingReports() which both require Conversation', async () => {
    const plan = { id: 'vp-1', report: { summary: 'met the owner', conversation: null }, outcome: 'success', nextActionType: 'call_again', checkin: { id: 'ci-1' } };
    const prisma = prismaFor([plan]);
    const svc = makeVisitService(prisma);
    const result = await svc.complianceKpi(MANAGER_USER);
    expect(result.completed).toBe(1);
    expect(result.plansWithoutReport).toBe(0);
    expect(result.reportCompletionPct).toBe(100);
  });

  it('a checked-in plan missing summary is counted incomplete, and reportCompletionPct reflects it', async () => {
    const plan = { id: 'vp-1', report: { summary: '', conversation: 'y' }, outcome: 'success', nextActionType: 'call_again', checkin: { id: 'ci-1' } };
    const prisma = prismaFor([plan]);
    const svc = makeVisitService(prisma);
    const result = await svc.complianceKpi(MANAGER_USER);
    expect(result.completed).toBe(0);
    expect(result.plansWithoutReport).toBe(1);
    expect(result.reportCompletionPct).toBe(0);
  });

  it('a plan without a check-in is excluded from the visited/completed denominator entirely', async () => {
    const plan = { id: 'vp-1', report: null, outcome: null, nextActionType: null, checkin: null };
    const prisma = prismaFor([plan]);
    const svc = makeVisitService(prisma);
    const result = await svc.complianceKpi(MANAGER_USER);
    expect(result.reportCompletionPct).toBe(100); // 0/0 visited → defined as 100% per current code
    expect(result.plansWithoutReport).toBe(0);
  });
});
