import {
  physicalVisitWhere, callTextWhere, visitAgencyWhere, completedActivityWhere,
  isPhysicalVisitDone, isCallTextDone, isVisitAgencyDone, isCompletedActivity,
  CALL_TEXT_TEMPLATE, VISIT_AGENCY_TEMPLATE, NOT_PHYSICAL_TEMPLATES,
} from '../../src/common/reporting-metrics';
import { workedWhere } from '../../src/common/activity-progress';
import { keyedAsWhere } from '../../src/common/activity-label';

/**
 * #reporting-R2 — the shared, history-preserving reporting predicates.
 *
 * These are the single source of truth for how completed VisitPlan activities are classified:
 *   - Physical Visit  = made AND NOT Call/Text, legacy workflowTemplate=NULL STILL counts
 *   - Call / Text     = made AND workflowTemplate='call_appointment'
 *   - Visit Agency    = made AND workflowTemplate='routine_visit'
 *   - Completed Act.  = made (any template)
 * "Made" was status 'done' until 2026-12-08, which waits for the seller's last step; it is now
 * activity-progress.ts `isWorked`: done, reported, checked in, or the call recorded.
 * Derived ONLY from that + raw workflowTemplate — never templateFor()/actionType/visitType.
 */

const done = (workflowTemplate: string | null | undefined) => ({ status: 'done', workflowTemplate });

describe('#reporting-R2 in-memory predicates', () => {
  it('A. Visit Agency (done, routine_visit) → Visited (physical) AND Visit Agency', () => {
    const p = done(VISIT_AGENCY_TEMPLATE);
    expect(isPhysicalVisitDone(p)).toBe(true);   // counts as Visited
    expect(isVisitAgencyDone(p)).toBe(true);
    expect(isCallTextDone(p)).toBe(false);
    expect(isCompletedActivity(p)).toBe(true);
  });

  it('B. Call / Text (done, call_appointment) → NOT Visited', () => {
    const p = done(CALL_TEXT_TEMPLATE);
    expect(isPhysicalVisitDone(p)).toBe(false);  // must NOT count as Visited
    expect(isCallTextDone(p)).toBe(true);
    expect(isVisitAgencyDone(p)).toBe(false);
    expect(isCompletedActivity(p)).toBe(true);   // but IS a completed activity
  });

  it('C. Legacy (done, workflowTemplate=NULL) → STILL Visited', () => {
    const p = done(null);
    expect(isPhysicalVisitDone(p)).toBe(true);   // history-preserving: null is kept
    expect(isCallTextDone(p)).toBe(false);
    expect(isVisitAgencyDone(p)).toBe(false);    // not the strict template
    expect(isCompletedActivity(p)).toBe(true);
  });

  it('C2. Legacy (done, workflowTemplate=undefined) → STILL Visited', () => {
    const p = done(undefined);
    expect(isPhysicalVisitDone(p)).toBe(true);
    expect(isCompletedActivity(p)).toBe(true);
  });

  it('C3. Other legacy template (done, "onboarding") → STILL Visited (only call_appointment is carved)', () => {
    const p = done('onboarding');
    expect(isPhysicalVisitDone(p)).toBe(true);
    expect(isCallTextDone(p)).toBe(false);
  });

  it('D. Completed Activities = any done (routine_visit, call_appointment, null all qualify)', () => {
    expect(isCompletedActivity(done(VISIT_AGENCY_TEMPLATE))).toBe(true);
    expect(isCompletedActivity(done(CALL_TEXT_TEMPLATE))).toBe(true);
    expect(isCompletedActivity(done(null))).toBe(true);
  });

  it('E. Cancelled Call/Text → not completed, not Visited, not Call/Text-completed', () => {
    const p = { status: 'cancelled', workflowTemplate: CALL_TEXT_TEMPLATE };
    expect(isCompletedActivity(p)).toBe(false);
    expect(isPhysicalVisitDone(p)).toBe(false);
    expect(isCallTextDone(p)).toBe(false);
  });

  it('E2. Cancelled Visit Agency / pending plans → not completed, not Visited', () => {
    expect(isPhysicalVisitDone({ status: 'cancelled', workflowTemplate: VISIT_AGENCY_TEMPLATE })).toBe(false);
    expect(isPhysicalVisitDone({ status: 'pending', workflowTemplate: null })).toBe(false);
    expect(isCompletedActivity({ status: 'pending', workflowTemplate: null })).toBe(false);
  });

  it('F. Call/Text counts exactly once (isCallTextDone true only for done call_appointment)', () => {
    expect(isCallTextDone(done(CALL_TEXT_TEMPLATE))).toBe(true);
    expect(isCallTextDone(done(VISIT_AGENCY_TEMPLATE))).toBe(false);
    expect(isCallTextDone(done(null))).toBe(false);
    expect(isCallTextDone({ status: 'cancelled', workflowTemplate: CALL_TEXT_TEMPLATE })).toBe(false);
  });
});

describe('made, before the last step is saved (2026-12-08)', () => {
  const open = (over: Record<string, unknown>) => ({ status: 'pending', workflowTemplate: VISIT_AGENCY_TEMPLATE, ...over });
  it('a visit checked in or reported counts; one that nobody touched does not', () => {
    expect(isPhysicalVisitDone(open({ checkin: { id: 'c' } }))).toBe(true);
    expect(isPhysicalVisitDone(open({ report: { id: 'r' } }))).toBe(true);
    expect(isPhysicalVisitDone(open({}))).toBe(false);
    expect(isCallTextDone(open({ workflowTemplate: CALL_TEXT_TEMPLATE, communicationType: 'text' }))).toBe(true);
  });
  it('a cancelled, moved or postponed one never does, whatever is on it', () => {
    for (const status of ['cancelled', 'rescheduled', 'postponed']) {
      expect(isCompletedActivity(open({ status, checkin: { id: 'c' }, report: { id: 'r' } }))).toBe(false);
    }
  });
});

describe('#reporting-R2 Prisma where fragments', () => {
  it('completedActivityWhere = made', () => {
    expect(completedActivityWhere()).toEqual({ AND: [workedWhere()] });
  });

  it('callTextWhere = made AND call_appointment', () => {
    expect(callTextWhere()).toEqual({ AND: [workedWhere(), { workflowTemplate: 'call_appointment' }] });
  });

  it('visitAgencyWhere = made AND routine_visit', () => {
    expect(visitAgencyWhere()).toEqual({ AND: [workedWhere(), { workflowTemplate: 'routine_visit' }] });
  });

  // Moved 2026-12-08: the report-only types (Old Customer, Orientation, ...) are not visits either.
  // Moved 2026-12-27 (owner: "Every keyed activity, its topic"): made AND keyed as a visit - the work
  // ledger's rule; test/common/keyed-topic-one-count.spec.ts proves it row by row, NULL branches included.
  it('physicalVisitWhere = made AND keyed as a visit (the Seller Report\'s rule) - legacy null still a visit', () => {
    const w = physicalVisitWhere();
    expect(w).toEqual({ AND: [workedWhere(), keyedAsWhere(['visit'])] });
    // the NULL branches are explicit, so a plan with no template and no action is never dropped
    expect(JSON.stringify(w)).toContain('{"workflowTemplate":null}');
    expect(JSON.stringify(w)).toContain('{"actionType":null}');
  });
});
