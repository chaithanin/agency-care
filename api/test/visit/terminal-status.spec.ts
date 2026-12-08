import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  isWorkflowComplete, settleTerminalStatus, shouldFinalise, stepStates,
} from '../../src/visit/visit-workflow.service';

/**
 * A finished visit that stayed "Pending" forever (reported 2026-10-06).
 *
 * A salesperson completed a Visit Agency workflow — all six steps green, the stepper reading
 * **Completed** — and the plan header still said `Status: Pending`. Her work then appeared nowhere:
 * `status: 'done'` is what the agency's visit count, its last-visit date, the Agency Score, the
 * Matrix tick, Analytics and AI Insight all filter on.
 *
 * TWO ANSWERS TO ONE QUESTION. The stepper derived "done" from the data on every read. The STATUS
 * was written once, as a side effect inside the Next Action handler:
 *
 *     const completing = isRoutine && !cancelling && !!p.checkin?.checkOutAt;
 *
 * That is only right when Next Action happens to be the last step performed. Save the Next Action
 * before checking out — which the UI allows — and the condition is false; check out afterwards and
 * nothing ever re-evaluates it. The plan is finished, looks finished, and is `pending` for good.
 *
 * The fix is not a second condition in the check-out handler; that would be the same bug with more
 * places to forget. The decision is made from the data, by the same function the stepper uses,
 * every time any step changes.
 */

const SRC = readFileSync(join(__dirname, '..', '..', 'src', 'visit', 'visit-workflow.service.ts'), 'utf8');

/** A Visit Agency plan with every step satisfied; tests take pieces away. */
const complete = () => ({
  id: 'vp1',
  workflowTemplate: 'routine_visit',
  status: 'pending',
  purpose: ['relationship_visit'],
  note: 'planning notes',
  checklist: { brochure: true },
  checkin: { checkOutAt: new Date('2026-10-06T07:07:00Z'), photos: [{ phase: 'activity' }] },
  report: { summary: 'what happened', conversation: 'result / next action' },
  nextActionType: 'call_again',
});

describe('the six steps of Visit Agency', () => {
  it('all done when the work is done', () => {
    const steps = stepStates(complete() as never, true);
    expect(steps.map((s) => s.key)).toEqual(['plan', 'checkin', 'activity', 'checkout', 'report', 'next_action']);
    expect(steps.every((s) => s.done)).toBe(true);
  });

  it.each([
    ['plan', { note: '' }],
    ['activity', { checkin: { checkOutAt: new Date(), photos: [] } }],
    ['checkout', { checkin: { checkOutAt: null, photos: [{ phase: 'activity' }] } }],
    ['report', { report: { summary: 'x', conversation: '' } }],
    ['next_action', { nextActionType: null }],
  ])('not complete while %s is outstanding', (_step, missing) => {
    expect(isWorkflowComplete({ ...complete(), ...missing } as never, true)).toBe(false);
  });
});

describe('the order that broke it', () => {
  /**
   * The old condition, reinstated exactly, against the two orders a person can work in. Both end
   * with the same finished plan; only one of them used to be recorded as finished.
   */
  const oldCompleting = (atNextAction: { checkOutAt: Date | null }) => !!atNextAction.checkOutAt;

  it('check out, THEN Next Action — the old code got this right', () => {
    expect(oldCompleting({ checkOutAt: new Date() })).toBe(true);
  });

  it('Next Action, THEN check out — the old code left it pending for good', () => {
    expect(oldCompleting({ checkOutAt: null })).toBe(false);
    // Same plan, same finished state, a minute later. Nothing came back for it.
    expect(isWorkflowComplete(complete() as never, true)).toBe(true);
  });

  it('either order finishes the plan now', () => {
    expect(shouldFinalise(complete() as never, true)).toBe(true);
  });
});

describe('what may be finalised', () => {
  /**
   * FR07 (2026-10-13). This used to assert that every template except Visit Agency was marked done
   * at check-in and so never settled here. Being done at check-in is the thing FR07 forbids, so
   * the four report-gated templates are now settled on their report instead.
   */
  it('the report-gated templates are settled on a complete report', () => {
    for (const tpl of ['onboarding', 'bring_customer', 'call_followup', 'training']) {
      expect(shouldFinalise({ ...complete(), outcome: 'success', workflowTemplate: tpl } as never, true)).toBe(true);
    }
  });

  it('an incomplete report does not finish them', () => {
    for (const tpl of ['onboarding', 'bring_customer', 'call_followup']) {
      // Each of these has an Outcome stage, so the report is short of one field.
      expect(shouldFinalise({ ...complete(), workflowTemplate: tpl } as never, true)).toBe(false);
    }
  });

  it('Call / Text is still finalised by its own action, not here', () => {
    expect(shouldFinalise({ ...complete(), workflowTemplate: 'call_appointment' } as never, true)).toBe(false);
  });

  it('a cancelled plan is never reopened as done', () => {
    expect(shouldFinalise({ ...complete(), status: 'cancelled' } as never, true)).toBe(false);
  });

  it('an already-done plan is left alone', () => {
    expect(shouldFinalise({ ...complete(), status: 'done' } as never, true)).toBe(false);
  });

  it('an unfinished plan is not hurried along', () => {
    expect(shouldFinalise({ ...complete(), nextActionType: null } as never, true)).toBe(false);
  });
});

describe('settleTerminalStatus', () => {
  const db = (plan: unknown, convCount: number | Error = 0) => {
    const updates: unknown[] = [];
    return {
      updates,
      client: {
        visitPlan: {
          findUnique: async () => plan,
          update: async (args: unknown) => { updates.push(args); return {}; },
        },
        conversationLog: {
          count: async () => { if (convCount instanceof Error) throw convCount; return convCount; },
        },
      },
    };
  };

  it('writes done exactly once, and says it did', async () => {
    const d = db(complete());
    await expect(settleTerminalStatus(d.client as never, 'vp1')).resolves.toBe(true);
    expect(d.updates).toEqual([{ where: { id: 'vp1' }, data: { status: 'done' } }]);
  });

  it('writes nothing when the plan is not finished', async () => {
    const d = db({ ...complete(), nextActionType: null });
    await expect(settleTerminalStatus(d.client as never, 'vp1')).resolves.toBe(false);
    expect(d.updates).toEqual([]);
  });

  it('a missing plan is not an error', async () => {
    const d = db(null);
    await expect(settleTerminalStatus(d.client as never, 'nope')).resolves.toBe(false);
  });

  it('a failed conversation count does not hold a finished plan open', async () => {
    // Same rule as the report gate: "could not tell" must not read as "nothing there", which would
    // keep someone's finished work from ever being counted.
    const warnings: string[] = [];
    const d = db(complete(), new Error('relation does not exist'));
    await expect(
      settleTerminalStatus(d.client as never, 'vp1', { warn: (m) => warnings.push(m) }),
    ).resolves.toBe(true);
    expect(warnings[0]).toContain('vp1');
  });
});

describe('driving the real service through the order that broke it', () => {
  /**
   * The tests above prove the pure functions, and the ones below prove the wiring by reading the
   * source — but neither catches the wiring being removed while the functions still pass, which is
   * exactly how this class of bug survives. So: a real `VisitWorkflowService`, a fake database, and
   * the two steps performed in the order that used to lose the plan.
   */
  const { VisitWorkflowService } = require('../../src/visit/visit-workflow.service');

  const noop = new Proxy({}, { get: () => async () => undefined });

  const serviceOn = (plan: Record<string, unknown>) => {
    const db = {
      visitPlan: {
        findUnique: async () => plan,
        update: async ({ data }: { data: Record<string, unknown> }) => { Object.assign(plan, data); return plan; },
        findMany: async () => [],
      },
      conversationLog: { count: async () => 1 },
      followUpTask: { create: async () => ({}) },
      agencyActivityMark: new Proxy({}, { get: () => async () => ({}) }),
      employee: { findUnique: async () => ({ id: 'e1' }) }, // the seller of the plan: next action asks whose it is
    };
    return new VisitWorkflowService(db as never, noop as never, noop as never, noop as never, noop as never);
  };
  const user = { id: 'u1', role: 'sales' };

  it('Next Action first, check-out second — the plan still ends up done', async () => {
    // At this moment there is no check-out: the old condition evaluated to false right here.
    const plan: Record<string, unknown> = {
      ...complete(), employeeId: 'e1', nextActionType: null, checkin: { checkOutAt: null, photos: [{ phase: 'activity' }] },
    };
    const svc = serviceOn(plan);

    await svc.setNextAction(user, 'vp1', 'call_again', '2026-10-08T03:00:00Z');
    expect(plan.status).toBe('pending'); // correct so far — the visit is not finished yet

    // She checks out afterwards. Nothing used to come back for this plan.
    plan.checkin = { checkOutAt: new Date(), photos: [{ phase: 'activity' }] };
    // 'agreement' is a manual step of another template: it touches the plan without changing what
    // Visit Agency counts as finished, which is exactly the point — ANY later mutation settles it.
    await svc.toggleStep(user, 'vp1', 'agreement', true);

    expect(plan.status).toBe('done');
  });

  it('and a plan that is genuinely unfinished is still left alone', async () => {
    const plan: Record<string, unknown> = { ...complete(), report: { summary: '', conversation: '' } };
    const svc = serviceOn(plan);
    await svc.toggleStep(user, 'vp1', 'agreement', true);
    expect(plan.status).toBe('pending');
  });
});

describe('where the decision is made', () => {
  it('the Next Action handler no longer decides it alone', () => {
    // Anchored to the line start so it tests CODE: `settleTerminalStatus`'s doc comment quotes the
    // old condition on purpose, and an unanchored match found that instead of the statement.
    expect(SRC).not.toMatch(/^\s*const completing\s*=/m);
    expect(SRC).toMatch(/^\s*\*\s+const completing = isRoutine/m); // still explained, just not done
  });

  it('every workflow mutation settles the plan on its way out', () => {
    // The read-only progress() must NOT: a GET does not write.
    expect(SRC).toContain('return this.settleAndProgress(id);');
    const settleAndProgress = /private async settleAndProgress[\s\S]*?\n  }/.exec(SRC)?.[0] ?? '';
    expect(settleAndProgress).toContain('settleTerminalStatus(this.prisma, id, this.logger)');
    expect(settleAndProgress).toContain('return this.progress(id);'); // not itself — that recursed
  });

  it('check-out and report submission settle it too, since either can be last', () => {
    const visit = readFileSync(join(__dirname, '..', '..', 'src', 'visit', 'visit.service.ts'), 'utf8');
    expect(visit).toContain('settleTerminalStatus(this.prisma, checkin.visitPlanId, this.logger)');
    expect(visit).toContain('settleTerminalStatus(this.prisma, plan.id, this.logger)');
  });

  it('cancellation stays with the step that means it', () => {
    expect(SRC).toContain("...(cancelling ? { status: 'cancelled' as never } : {}),");
  });
});
