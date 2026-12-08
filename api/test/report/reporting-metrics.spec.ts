import {
  physicalVisitWhere, callTextWhere, visitAgencyWhere, completedActivityWhere,
  isPhysicalVisitDone, isCallTextDone, isVisitAgencyDone, isCompletedActivity,
  CALL_TEXT_TEMPLATE, VISIT_AGENCY_TEMPLATE, NOT_PHYSICAL_TEMPLATES,
} from '../../src/common/reporting-metrics';

/**
 * #reporting-R2 — the shared, history-preserving reporting predicates.
 *
 * These are the single source of truth for how completed VisitPlan activities are classified:
 *   - Physical Visit  = done AND NOT Call/Text, legacy workflowTemplate=NULL STILL counts
 *   - Call / Text     = done AND workflowTemplate='call_appointment'
 *   - Visit Agency    = done AND workflowTemplate='routine_visit'
 *   - Completed Act.  = done (any template)
 * Derived ONLY from status + raw workflowTemplate — never templateFor()/actionType/visitType.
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

describe('#reporting-R2 Prisma where fragments', () => {
  it('completedActivityWhere = { status: done }', () => {
    expect(completedActivityWhere()).toEqual({ status: 'done' });
  });

  it('callTextWhere = done AND call_appointment', () => {
    expect(callTextWhere()).toEqual({ status: 'done', workflowTemplate: 'call_appointment' });
  });

  it('visitAgencyWhere = done AND routine_visit', () => {
    expect(visitAgencyWhere()).toEqual({ status: 'done', workflowTemplate: 'routine_visit' });
  });

  // Moved 2026-12-08: the report-only types (Old Customer, Orientation, ...) are not visits either.
  it('physicalVisitWhere = done AND (not Call/Text, not a report-only type, OR IS NULL) — explicit NULL branch preserves legacy', () => {
    const w = physicalVisitWhere();
    expect(w.status).toBe('done');
    // Must carry BOTH branches so workflowTemplate=NULL rows are never dropped (Prisma/SQL null safety).
    expect(w.OR).toEqual([
      { workflowTemplate: { notIn: NOT_PHYSICAL_TEMPLATES } },
      { workflowTemplate: null },
    ]);
  });
});
