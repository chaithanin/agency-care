import { readFileSync } from 'fs';
import { join } from 'path';
import { VisitStatus } from '@prisma/client';
import { LIVE_STATUSES, isLiveStatus, shouldFinalise } from '../../src/visit/visit-workflow.service';

/**
 * `POST /visits/workflow-settle-stuck` answered 500 every time it was called (2026-10-11).
 *
 * Found by firing it against production, which is the only way it could have been found: the
 * failure is a RUNTIME one and the build was clean.
 *
 *   PrismaClientValidationError: Invalid `prisma.visitPlan.findMany()` invocation
 *     where: { status: { in: ["pending","in_progress","waiting_confirmation","confirmed","on_route"] } }
 *     Invalid value for argument `in`. Expected VisitStatus.
 *
 * `in_progress` is a Task / HelpRequest / Onboarding status. It has never been a VisitStatus. It
 * sat in `LIVE_STATUSES` and `as never` at the call site stopped TypeScript from saying so - the
 * same shape as the audit finding where "a cast that made it pass hid a real failure".
 *
 * So the endpoint built to rescue plans stuck at `pending` had itself never run. The plans it was
 * meant to settle - visits whose work was done, recorded, and invisible to every report that
 * filters on `status = 'done'` - were still sitting there.
 *
 * The list is now typed `VisitStatus[]` and the cast is gone, so this is a build error rather than
 * a 500. The first test below is the belt to that braces: it compares the list against the enum
 * Prisma actually generated, which is what the database will accept.
 */

describe('every live status is a real VisitStatus', () => {
  it('matches the enum Prisma generated - this is the test that was missing', () => {
    const known = Object.values(VisitStatus) as string[];
    for (const s of LIVE_STATUSES) {
      expect(known).toContain(s);
    }
  });

  it('the value that caused the 500 is gone', () => {
    expect(LIVE_STATUSES as readonly string[]).not.toContain('in_progress');
    expect(Object.values(VisitStatus) as string[]).not.toContain('in_progress');
  });

  it('holds exactly the four statuses a plan can still be running in', () => {
    expect([...LIVE_STATUSES].sort()).toEqual(['confirmed', 'on_route', 'pending', 'waiting_confirmation']);
  });

  it('the settled statuses are excluded, rescheduled among them', () => {
    // `rescheduled` is deliberate, not an oversight: rescheduling creates a NEW plan, so the old
    // row is finished. VisitService reads it the same way in three places.
    for (const s of ['done', 'cancelled', 'postponed', 'rescheduled']) {
      expect(LIVE_STATUSES as readonly string[]).not.toContain(s);
    }
  });

  it('every status in the schema is either live or settled - nothing is unclassified', () => {
    const settled = ['done', 'cancelled', 'postponed', 'rescheduled'];
    for (const s of Object.values(VisitStatus) as string[]) {
      expect(settled.includes(s) || (LIVE_STATUSES as readonly string[]).includes(s)).toBe(true);
    }
  });
});

describe('isLiveStatus', () => {
  it('true for each live status', () => {
    for (const s of LIVE_STATUSES) expect(isLiveStatus(s)).toBe(true);
  });

  it('false for a settled one', () => {
    expect(isLiveStatus('done')).toBe(false);
    expect(isLiveStatus('cancelled')).toBe(false);
    expect(isLiveStatus('rescheduled')).toBe(false);
  });

  it('false for the old bogus value, so no row can match it either', () => {
    expect(isLiveStatus('in_progress')).toBe(false);
  });

  it('survives a missing or odd status rather than throwing', () => {
    // It reads off a loose row, so it must tolerate whatever is there.
    expect(isLiveStatus(null)).toBe(false);
    expect(isLiveStatus(undefined)).toBe(false);
    expect(isLiveStatus('')).toBe(false);
    expect(isLiveStatus(0)).toBe(false);
    expect(isLiveStatus({})).toBe(false);
  });
});

describe('the query can no longer be written without the compiler checking it', () => {
  const src = readFileSync(join(__dirname, '..', '..', 'src', 'visit', 'visit-workflow.service.ts'), 'utf8');

  it('the settleStuck query has no `as never` cast', () => {
    const block = /const candidates = await this\.prisma\.visitPlan\.findMany\([\s\S]*?\}\);/.exec(src)?.[0] ?? '';
    expect(block).toContain('status: { in: [...LIVE_STATUSES] }');
    expect(block).not.toContain('as never');
  });

  it('the list is typed against the Prisma enum, not left as loose strings', () => {
    expect(src).toContain('LIVE_STATUSES: readonly VisitStatus[]');
    expect(src).toContain("import { VisitStatus } from '@prisma/client';");
  });
});

describe('what settleStuck will actually move, once it runs', () => {
  /**
   * A genuinely finished Visit Agency plan. Every field here is load-bearing, because the six steps
   * are DERIVED from the data rather than read from `workflowSteps`:
   *
   *   plan        purpose >= 1 AND note non-empty AND at least one checklist item
   *   checkin     a checkin row exists
   *   activity    a photo with phase 'activity' (not any photo)
   *   checkout    checkOutAt set
   *   report      summary AND conversation both non-empty
   *   next_action nextActionType set
   *
   * My first draft of this fixture left out purpose/note/checklist and used a 'checkin' photo, and
   * the test failed. The test was wrong, not the code - recorded here so the next person does not
   * "fix" the production rule to match a thin fixture.
   */
  const plan = (over: Record<string, unknown> = {}) => ({
    workflowTemplate: 'routine_visit',
    status: 'pending',
    purpose: ['follow_up'],
    note: 'Planned the route and the talking points',
    checklist: { brochure: true },
    checkin: { checkinAt: new Date(), checkOutAt: new Date(), photos: [{ phase: 'activity' }] },
    report: { visitType: 'visit_agency', summary: 'Met the owner', conversation: 'Agreed next steps' },
    nextActionType: 'follow_up',
    ...over,
  });

  it('a finished Visit Agency plan still sitting at pending is settled', () => {
    expect(shouldFinalise(plan() as never, true)).toBe(true);
  });

  it('a plan already done is left alone, so running it twice is safe', () => {
    expect(shouldFinalise(plan({ status: 'done' }) as never, true)).toBe(false);
  });

  it('a cancelled plan is left alone', () => {
    expect(shouldFinalise(plan({ status: 'cancelled' }) as never, true)).toBe(false);
  });

  /**
   * FR07 changed what this test is about (2026-10-13).
   *
   * It used to read "only Visit Agency is settled this way - other templates finish at check-in",
   * and finishing at check-in is exactly what FR07 forbids: the meeting was Completed before the
   * report existed. The four report-gated templates are now settled HERE, on their report.
   */
  it('a report-gated template is settled once its report is in', () => {
    expect(shouldFinalise(plan({ workflowTemplate: 'bring_customer', outcome: 'success' }) as never, true)).toBe(true);
    expect(shouldFinalise(plan({ workflowTemplate: 'onboarding', outcome: 'success' }) as never, true)).toBe(true);
  });

  it('and is NOT settled while a required field is missing', () => {
    // Bring Customer has an Outcome stage, so its report is not complete without one.
    expect(shouldFinalise(plan({ workflowTemplate: 'bring_customer' }) as never, true)).toBe(false);
    expect(shouldFinalise(plan({ workflowTemplate: 'bring_customer', outcome: 'success', nextActionType: null }) as never, true)).toBe(false);
    expect(shouldFinalise(plan({ workflowTemplate: 'bring_customer', outcome: 'success', report: null }) as never, true)).toBe(false);
    // No conversation, from the report field or a ConversationLog row.
    expect(shouldFinalise(plan({ workflowTemplate: 'bring_customer', outcome: 'success', report: { summary: 'Met the owner' } }) as never, false)).toBe(false);
  });

  it('Training is settled without an Outcome, because it has no Outcome stage', () => {
    // Requiring one would demand a field the Training flow never shows, and no amount of work
    // would clear it.
    expect(shouldFinalise(plan({ workflowTemplate: 'training' }) as never, true)).toBe(true);
  });

  it('Call / Text is still not settled from here', () => {
    // `callTextNextAction` is the one action that can complete it, and it finalises the plan itself.
    expect(shouldFinalise(plan({ workflowTemplate: 'call_appointment' }) as never, true)).toBe(false);
  });
});
