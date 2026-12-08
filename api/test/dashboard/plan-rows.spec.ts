import {
  CALL_OR_TEXT_OPEN, PLAN_BUCKETS, type RowPlan, callOrTextOpen, inPlanBucket, planBucket, planCategory, planPurpose, planRow, planVsActual,
} from '../../src/dashboard/plan-rows.rules';
import { REPORT_TYPES } from '../../../web/src/utils/reportTypes';

/**
 * Dashboard -> Plan vs Actual, and the row every list of activities shows (2026-12-08: "fix the
 * 'visited successfully', it needs to show the activities: name, category, details").
 *
 *  - the tiles: what each counts, on every combination of status, report, check-in, call and outcome;
 *  - the category: one of the ten types, and never the two words "Call / Text" together;
 *  - the row: purpose, details, the words, and whether the report is written or missing.
 */
const TODAY = '2026-12-08';
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const plan = (over: Partial<RowPlan> = {}): RowPlan => ({
  id: 'p', planDate: day(TODAY), status: 'pending', outcome: null, workflowTemplate: 'routine_visit',
  agency: { id: 'ag', code: 'A001', name: 'Siam Homes' }, employee: { id: 'e1', name: 'Phak' }, checkin: null, report: null, ...over,
});

describe('Plan vs Actual', () => {
  const every: RowPlan[] = [];
  for (const status of ['pending', 'confirmed', 'done', 'cancelled', 'rescheduled', 'postponed']) {
    for (const outcome of [null, 'success', 'agency_closed', 'cannot_contact']) {
      for (const report of [null, { id: 'r' }]) {
        for (const checkin of [null, { id: 'c' }]) {
          for (const communicationType of [null, 'call']) every.push(plan({ status, outcome, report, checkin, communicationType }));
        }
      }
    }
  }

  it('each tile is as many plans as its list, and no plan is both a success and a failure', () => {
    const t = planVsActual(every);
    const n = (b: (typeof PLAN_BUCKETS)[number]) => every.filter((p) => inPlanBucket(b, p)).length;
    expect(t).toMatchObject({ planned: n('planned'), made: n('made'), visitedSuccessfully: n('visited'), unableToComplete: n('unable') });
    expect(every.some((p) => inPlanBucket('visited', p) && inPlanBucket('unable', p))).toBe(false);
    // made = the successes + what was made and failed; the cancelled ones are the rest of "unable"
    expect(t.made).toBe(t.visitedSuccessfully + t.unableToComplete - every.filter((p) => p.status === 'cancelled').length);
    expect(t.completionPct).toBe(Math.round((t.made / t.planned) * 100));
  });

  it('a call that was made counts before its Next Action is saved; a cancelled one never does', () => {
    expect(inPlanBucket('visited', plan({ communicationType: 'call' }))).toBe(true);
    expect(inPlanBucket('visited', plan({ checkin: { id: 'c' } }))).toBe(true);
    expect(inPlanBucket('visited', plan())).toBe(false);
    expect(inPlanBucket('made', plan({ status: 'cancelled', report: { id: 'r' } }))).toBe(false);
    expect(inPlanBucket('unable', plan({ checkin: { id: 'c' }, outcome: 'agency_closed' }))).toBe(true);
  });

  it('no plans is 0%, and a bucket nobody knows is the whole list', () => {
    expect(planVsActual([])).toEqual({ planned: 0, made: 0, visitedSuccessfully: 0, unableToComplete: 0, completionPct: 0 });
    expect(['visited', 'made', '', undefined, 'x'].map(planBucket)).toEqual(['visited', 'made', 'planned', 'planned', 'planned']);
  });
});

describe('the category', () => {
  it('is the name of the type selector for every one of the ten types', () => {
    for (const t of REPORT_TYPES) {
      expect(planCategory({ workflowTemplate: t.template, communicationType: t.callOrText ?? null })).toBe(t.label);
    }
  });

  it('a Call / Text nobody has marked says so, and only that one offers the choice', () => {
    expect(planCategory({ workflowTemplate: 'call_appointment' })).toBe(CALL_OR_TEXT_OPEN);
    expect(callOrTextOpen({ workflowTemplate: 'call_appointment' })).toBe(true);
    expect(callOrTextOpen({ workflowTemplate: 'call_appointment', plannedCommunicationType: 'text' })).toBe(false);
    expect(callOrTextOpen({ workflowTemplate: 'call_appointment', communicationType: 'call' })).toBe(false);
    expect(callOrTextOpen({ workflowTemplate: 'routine_visit' })).toBe(false);
  });

  it('never reads "Call / Text", whatever an older plan holds', () => {
    const templates = [null, 'call_appointment', 'call_followup', 'line_followup', 'onboarding', 'bring_customer', 'training', 'routine_visit', 'event'];
    for (const workflowTemplate of templates) {
      for (const actionType of [null, 'call', 'line', 'visit', 'other', 'Inform about new project']) {
        const said = planCategory({ workflowTemplate, actionType });
        expect(said).toBeTruthy();
        expect(said).not.toBe('Call / Text');
      }
    }
    expect(planCategory({ workflowTemplate: 'call_followup' })).toBe('Call Follow-up');
    expect(planCategory({})).toBe('Visit');
  });
});

describe('the row', () => {
  it('the purpose is what was chosen on the plan, once, without the letters of the Matrix', () => {
    const kit = 'Bring marketing materials (Sales Kit, Brochure, Flyers)';
    expect(planPurpose({ purpose: [kit, 'Inform about new project'], actionType: kit })).toBe(`${kit}, Inform about new project`);
    expect(planPurpose({ purpose: [], actionType: 'visit' })).toBeNull();
    expect(planPurpose({ purpose: null, actionType: 'Renew agency agreement' })).toBe('Renew agency agreement');
  });

  it('carries the details, the words of the report and the mark', () => {
    const done = planRow(plan({
      status: 'pending', communicationType: 'call', workflowTemplate: 'call_appointment', requestDetails: 'Ask about the June event',
      note: 'Call after lunch [matrix]', report: { id: 'r', summary: 'He will bring two customers', recipientName: 'Khun A' },
    }), 'Price · wants 5%', TODAY);
    expect(done).toMatchObject({
      type: 'Call Agency', agencyId: 'ag', agency: 'A001 Siam Homes', seller: 'Phak', recipient: 'Khun A',
      details: 'Ask about the June event\nCall after lunch', written: 'He will bring two customers\nConversation: Price · wants 5%',
      reportState: 'written', worked: true, followUpMissing: true,
    });
    // the planning note is the only text of a plan nobody reported on, so it is not printed twice
    const planned = planRow(plan({ note: 'Call after lunch' }), undefined, TODAY);
    expect(planned).toMatchObject({ details: null, written: 'Plan note: Call after lunch', reportState: 'waiting' });
    expect(planRow(plan({ planDate: day('2026-12-07') }), undefined, TODAY).reportState).toBe('missing');
  });
});
