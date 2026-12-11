import { APPOINTMENT_DONE_STATUSES, APPOINTMENT_MARK_NOTE } from '../../src/agency-matrix/matrix-letters.rules';
import { BLANK, WORK_KINDS, WORK_KIND_INFO, appointmentKinds, byAgency, byPerson, dealKind, markKinds, matchesWords, newestFirst, officeVisitKinds, planKinds, sumOf, withoutRepeats, type WorkItem, type WorkKind } from '../../src/work-ledger/work-ledger.rules';

/**
 * The one list of the sales team's work that the Seller Report, Agency Performance, KPI and the Manager
 * Report count (2026-12-08). What is fixed here: which kind each record is, that a thing recorded twice
 * is counted once, and that nothing is dropped.
 */

const item = (id: string, kinds: WorkKind[], over: Partial<WorkItem> = {}): WorkItem =>
  ({ ...BLANK, id, recordId: id, source: 'plan', kinds, date: '2026-12-03', people: ['e1'], agencyId: 'a1', ...over });
const plan = (over = {}) => ({ status: 'done', ...over });

describe('what a plan was', () => {
  it('call and text are two kinds, ours and theirs', () => {
    expect(planKinds(plan({ workflowTemplate: 'call_appointment', communicationType: 'call' }))).toEqual(['call_agency']);
    expect(planKinds(plan({ workflowTemplate: 'call_appointment', communicationType: 'text' }))).toEqual(['text_agency']);
    expect(planKinds(plan({ workflowTemplate: 'agency_called_us' }))).toEqual(['agency_called_us']);
    expect(planKinds(plan({ workflowTemplate: 'agency_texted_us' }))).toEqual(['agency_texted_us']);
  });

  it('an old Call / Text that never said which is in neither', () => {
    expect(planKinds(plan({ workflowTemplate: 'call_appointment' }))).toEqual(['call_or_text']);
  });

  it('a visit, a visit to us, a customer, an orientation, an old customer', () => {
    expect(planKinds(plan({ workflowTemplate: 'routine_visit' }))).toEqual(['visit_agency']);
    expect(planKinds(plan({ workflowTemplate: null }))).toEqual(['visit_agency']); // a legacy plan is a visit
    expect(planKinds(plan({ workflowTemplate: 'agency_visits_us' }))).toEqual(['agency_visits_us']);
    expect(planKinds(plan({ workflowTemplate: 'new_customer_by_agency' }))).toEqual(['have_customer']);
    expect(planKinds(plan({ workflowTemplate: 'orientation' }))).toEqual(['orientation']);
    expect(planKinds(plan({ workflowTemplate: 'old_customer' }))).toEqual(['old_customer']);
  });

  it('a visit whose report says it was an orientation, or that the agency brought somebody, is both', () => {
    expect(planKinds(plan({ workflowTemplate: 'routine_visit', report: { visitType: 'project_orientation' } }))).toEqual(['visit_agency', 'orientation']);
    expect(planKinds(plan({ workflowTemplate: 'routine_visit', report: { visitType: 'agency_brings_client' } }))).toEqual(['visit_agency', 'have_customer']);
  });

  it('an event is work, and none of the kinds asked for', () => {
    expect(planKinds(plan({ workflowTemplate: 'event' }))).toEqual([]);
  });
});

describe('what an office visit was', () => {
  it('an agency that came, alone or with a customer', () => {
    expect(officeVisitKinds({ visitType: 'agency_visit', purpose: null } as never)).toEqual(['agency_visits_us']);
    expect(officeVisitKinds({ visitType: 'agency_visit', purpose: null, broughtCustomer: 'yes' } as never)).toEqual(['agency_visits_us', 'have_customer']);
    expect(officeVisitKinds({ visitType: 'agency_visit', purpose: 'sign_agreement,orientation' } as never)).toEqual(['agency_visits_us', 'orientation']);
  });

  it('a customer who came is a customer; one who bought before is an old customer', () => {
    expect(officeVisitKinds({ visitType: null, purpose: 'walk_in' } as never)).toEqual(['have_customer']);
    expect(officeVisitKinds({ visitType: null, purpose: 'walk_in', customerKind: 'existing' } as never)).toEqual(['old_customer']);
  });
});

describe('a move on the deal board', () => {
  const won = new Set(['completed']);
  const move = (oldStage: string | null, newStage: string) => dealKind({ oldStage, newStage }, won);
  it('onto a hold is holding, off it without a sale is cancel holding', () => {
    expect(move('interested', 'holding')).toBe('holding');
    expect(move('holding', 'interested')).toBe('cancel_holding');
    expect(move('holding', 'cancelled')).toBe('cancel_holding');
  });
  it('a hold that was sold, or moved to the next hold, is not given up', () => {
    expect(move('holding', 'completed')).toBeNull();
    expect(move('holding', 'reserve')).toBeNull();
    expect(move('lead', 'interested')).toBeNull();
  });
});

describe('a thing recorded twice is counted once', () => {
  it("a seller's report of a visit that reception recorded too", () => {
    const visit = item('v', ['agency_visits_us', 'have_customer'], { source: 'office_visit' });
    expect(withoutRepeats([item('p', ['agency_visits_us']), visit]).map((i) => i.id)).toEqual(['v']);
    // another seller, another day or another agency is another visit
    for (const over of [{ people: ['e2'] }, { date: '2026-12-04' }, { agencyId: 'a2' }]) {
      expect(withoutRepeats([item('p', ['agency_visits_us'], over), visit])).toHaveLength(2);
    }
    // what the report adds stays: the orientation is not on the visit
    expect(withoutRepeats([item('p', ['agency_visits_us', 'orientation']), visit])[0].kinds).toEqual(['orientation']);
  });

  it('a reported call uses up one call of the phone log, in the same direction', () => {
    const log = (id: string, kind: WorkKind, over = {}) => item(id, [kind], { source: 'phone', ...over });
    const left = (items: WorkItem[]) => withoutRepeats(items).map((i) => i.id).sort();
    expect(left([item('p', ['call_agency']), log('c1', 'call_agency')])).toEqual(['p']);
    expect(left([item('p', ['call_agency']), log('c1', 'call_agency'), log('c2', 'call_agency')])).toEqual(['c2', 'p']);
    expect(left([item('p', ['call_agency']), log('c1', 'agency_called_us')])).toEqual(['c1', 'p']);
    expect(left([item('p', ['text_agency']), log('c1', 'call_agency')])).toEqual(['c1', 'p']);
    expect(left([item('p', ['call_agency']), log('c1', 'call_agency', { people: ['e2'] })])).toEqual(['c1', 'p']);
  });
});

describe('counting', () => {
  const items = [
    item('together', ['visit_agency'], { people: ['e1', 'e2'], reportState: 'missing' }),
    item('sold', ['sold'], { source: 'mango', value: 1_000_000.1, date: '2026-12-05' }),
    item('unknown', ['sold'], { source: 'mango', value: 2_000_000.2, people: [], sellerText: 'WALK IN', agencyId: null }),
    item('boss', ['visit_agency'], { people: ['e9'] }),
  ];

  it('a visit two people made is in both their rows and once in the total', () => {
    const { by } = byPerson(items, new Set(['e1', 'e2']));
    expect([by.get('e1')!.counts.visit_agency, by.get('e2')!.counts.visit_agency]).toEqual([1, 1]);
    expect(sumOf(items).counts.visit_agency).toBe(2);
    expect(by.get('e1')).toMatchObject({ soldValue: 1_000_000.1, reportsMissing: 1, lastDate: '2026-12-05' });
  });

  it('work of nobody in the list is returned as the rest, with the names on the records', () => {
    const { rest, restNames, restItems } = byPerson(items, new Set(['e1', 'e2']));
    expect(restItems.map((i) => i.id)).toEqual(['unknown', 'boss']);
    expect(rest).toMatchObject({ soldValue: 2_000_000.2, counts: expect.objectContaining({ sold: 1, visit_agency: 1 }) });
    expect(restNames).toEqual(['WALK IN']);
  });

  it('per agency, with who worked on it', () => {
    const by = byAgency(items);
    expect([...by.keys()]).toEqual(['a1']);
    expect([...by.get('a1')!.people].sort()).toEqual(['e1', 'e2', 'e9']);
    expect(by.get('a1')!.counts).toMatchObject({ visit_agency: 2, sold: 1 });
  });

  it('every kind has a name and says what it counts', () => {
    for (const k of WORK_KINDS) expect([k, !!WORK_KIND_INFO[k].label && WORK_KIND_INFO[k].counts.length > 10]).toEqual([k, true]);
  });
});

describe('the list behind a number', () => {
  it('newest first, and every word searched for must be on the row', () => {
    const rows = [item('b', [], { date: '2026-12-01' }), item('a', [], { date: '2026-12-03', time: '09:00' }), item('c', [], { date: '2026-12-03', time: '15:30' })];
    expect([...rows].sort(newestFirst).map((i) => i.id)).toEqual(['c', 'a', 'b']);
    expect(matchesWords('siam  PRICE', ['Siam Homes', 'Asked for the price list'])).toBe(true);
    expect(matchesWords('siam pool', ['Siam Homes', 'Asked for the price list'])).toBe(false);
    expect(matchesWords('', [])).toBe(true);
  });
});

/**
 * 2026-12-10, Agency Performance → "We visited" for one seller: "not integrated, data not showing".
 * A visit can be recorded on a plan, on an appointment, or by a tick on the Agency Matrix, and the
 * ledger read plans only: an appointment that took place and a V ticked straight on the Matrix were in
 * no figure. Now all three are read, and one visit recorded in more than one of them is counted once.
 */
describe('a visit, a call or a text recorded outside a plan', () => {
  it('a done tick on the Matrix is the kind of its letter; a planned one, a P, or one the appointment wrote is not', () => {
    const mark = (activityType: string, over = {}) => markKinds({ activityType, status: 'done', note: null, ...over });
    expect(mark('visit')).toEqual(['visit_agency']);
    expect(mark('visit_us')).toEqual(['agency_visits_us']);
    expect(mark('bring_customer')).toEqual(['have_customer']);
    expect(mark('call')).toEqual(['call_or_text']); // C is "Call / Text": it never says which
    expect(mark('line')).toEqual(['text_agency']); // L had no plan behind it at all
    expect(mark('plan')).toEqual([]);              // a P is an intention, not a visit
    expect(mark('event')).toEqual([]);
    expect(mark('visit', { status: 'planned' })).toEqual([]);
    expect(mark('visit', { note: APPOINTMENT_MARK_NOTE })).toEqual([]); // the appointment is read itself
  });

  it('an appointment that took place is what the Matrix shows for it; a gallery meeting or one without an agency is not', () => {
    const appt = (apptType: string | null, over = {}) => appointmentKinds({ apptType, status: 'completed', meetingMode: null, agencyId: 'a1', ...over });
    expect(appt('site_visit')).toEqual(['visit_agency']);
    expect(appt('showroom')).toEqual(['agency_visits_us']);
    expect(appt('call')).toEqual(['call_or_text']);
    expect(appt('bring_customer')).toEqual(['have_customer']);
    for (const status of APPOINTMENT_DONE_STATUSES) expect(appt('site_visit', { status })).toEqual(['visit_agency']);
    expect(appt('site_visit', { status: 'confirmed' })).toEqual([]);
    expect(appt('site_visit', { status: 'cancelled' })).toEqual([]);
    expect(appt('site_visit', { meetingMode: 'gallery' })).toEqual([]); // counted by its own flow
    expect(appt('site_visit', { agencyId: null })).toEqual([]);
  });

  it('one visit on a plan, an appointment and a tick is one visit, the plan first', () => {
    const plan = item('p', ['visit_agency']);
    const appt = item('ap', ['visit_agency'], { source: 'appointment' });
    const tick = item('m', ['visit_agency'], { source: 'matrix' });
    expect(withoutRepeats([tick, appt, plan]).map((i) => i.id)).toEqual(['p']);
    expect(withoutRepeats([tick, appt]).map((i) => i.id)).toEqual(['ap']);
    expect(withoutRepeats([tick]).map((i) => i.id)).toEqual(['m']);
    // another seller, another day or another agency is another visit
    for (const over of [{ people: ['e2'] }, { date: '2026-12-04' }, { agencyId: 'a2' }]) {
      expect(withoutRepeats([plan, item('m', ['visit_agency'], { source: 'matrix', ...over })])).toHaveLength(2);
    }
    // two plans of one day stay two: each was planned and reported on its own
    expect(withoutRepeats([plan, item('p2', ['visit_agency'])])).toHaveLength(2);
  });

  it('a C tick and a reported call of the same day are one contact, and it uses up the logged call', () => {
    const left = (items: WorkItem[]) => withoutRepeats(items).map((i) => i.id).sort();
    const tickC = item('m', ['call_or_text'], { source: 'matrix' });
    expect(left([item('p', ['call_agency']), tickC])).toEqual(['p']);
    expect(left([item('p', ['text_agency']), tickC])).toEqual(['p']); // the C tick is the same contact
    expect(left([tickC, item('c1', ['call_agency'], { source: 'phone' })])).toEqual(['m']);
    // a visit and a call to one agency on one day are two things
    expect(left([item('p', ['visit_agency']), tickC])).toEqual(['m', 'p']);
  });
});
