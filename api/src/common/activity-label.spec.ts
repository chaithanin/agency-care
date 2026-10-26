import { activityKindOf, activityLabel, activityReportTitle, ACTIVITY_LABEL } from './activity-label';

/**
 * Reported 2026-10-26 with screenshots: Nick filled in a **Call / Text Report** — the Call / Text
 * workflow, its own form, "K.Rose messaged about having client interested in rental" — and the
 * Activity Feed showed it as **Site Visit**, with the report behind it headed **Site Visit report**.
 * A phone message recorded as a visit to the agency's office.
 *
 * `home.service.ts` titled every visit report with the constant string 'Site Visit', reading
 * nothing from the plan. The plan has known all along: `workflowTemplate` is set explicitly by the
 * Matrix template selector, and both the Dashboard and the KPI service already key Call/Text off
 * `call_appointment`.
 */

describe('what the plan says it was', () => {
  it('a Call / Text plan is a call, not a visit', () => {
    expect(activityLabel({ workflowTemplate: 'call_appointment' })).toBe('Call / Text');
    expect(activityReportTitle({ workflowTemplate: 'call_appointment' })).toBe('Call / Text report');
  });

  it('the other templates keep their own names', () => {
    expect(activityLabel({ workflowTemplate: 'line_followup' })).toBe('LINE');
    expect(activityLabel({ workflowTemplate: 'visit_us' })).toBe('Visit Us');
    expect(activityLabel({ workflowTemplate: 'bring_customer' })).toBe('Bring Customer');
    expect(activityLabel({ workflowTemplate: 'event' })).toBe('Event');
  });

  it('a routine visit is still a site visit', () => {
    expect(activityLabel({ workflowTemplate: 'routine_visit' })).toBe('Site Visit');
  });

  it('ignores capitalisation and stray spaces, because the value is stored free-form', () => {
    expect(activityLabel({ workflowTemplate: ' Call_Appointment ' })).toBe('Call / Text');
  });
});

describe('a plan made before templates existed', () => {
  it('falls back to its actionType', () => {
    expect(activityLabel({ actionType: 'call' })).toBe('Call / Text');
    expect(activityLabel({ actionType: 'visit_us' })).toBe('Visit Us');
  });

  it('and the template still wins when both are set', () => {
    // the Matrix writes actionType 'call' alongside the call_appointment template; they agree, but
    // where they ever disagreed the explicit choice is the one somebody made
    expect(activityKindOf({ workflowTemplate: 'visit_us', actionType: 'call' })).toBe('visit_us');
  });
});

describe('when the plan says nothing', () => {
  it('it is a site visit, which is what those rows have always been', () => {
    // relabelling years of untemplated routine plans as "Other" would make the history say less
    expect(activityLabel({})).toBe('Site Visit');
    expect(activityLabel(null)).toBe('Site Visit');
    expect(activityLabel(undefined)).toBe('Site Visit');
    expect(activityLabel({ workflowTemplate: null, actionType: null })).toBe('Site Visit');
  });

  it('an unrecognised value falls through rather than being shown raw', () => {
    expect(activityLabel({ workflowTemplate: 'something_new' })).toBe('Site Visit');
  });
});

describe('the words themselves', () => {
  it('are the ones the Matrix legend already uses on screen', () => {
    // AgencyMatrixPage META: P Plan · C Call / Text · L LINE · V Visit Agency · U Visit Us ·
    // B Bring Customer · E Event · O Other
    expect(ACTIVITY_LABEL.call).toBe('Call / Text');
    expect(ACTIVITY_LABEL.line).toBe('LINE');
    expect(ACTIVITY_LABEL.visit_us).toBe('Visit Us');
    expect(ACTIVITY_LABEL.bring_customer).toBe('Bring Customer');
  });

  it('and the report title is the label plus one word', () => {
    expect(activityReportTitle({ workflowTemplate: 'visit_us' })).toBe('Visit Us report');
  });
});
