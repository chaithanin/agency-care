import { readFileSync } from 'fs';
import { join } from 'path';
import { eventHref, plannedVsActual } from '../../../web/src/utils/timelineEvents';

/**
 * FR14 - interactive visits and purpose of visit (2026-10-13).
 *
 * Acceptance, verbatim: "Planned purpose is visible before the visit; the actual outcome is
 * recorded separately. Opening the same visit from calendar, feed or agency history displays the
 * same record."
 *
 * ── What was already right ────────────────────────────────────────────────────
 *
 * `/visits/:id` is a single shared detail view, and five entry points already reached it: the
 * calendar (AppointmentPage), the feed (MyDayPage), Plans, the Matrix and the report list. It
 * already shows the schedule, check-in status, attendees and the submitted report, and supports
 * notes, photos, attachments and follow-ups.
 *
 * ── The two gaps ──────────────────────────────────────────────────────────────
 *
 * 1. AGENCY HISTORY COULD NOT OPEN ANYTHING. Every entry in `AgencyTimeline` was inert - no link,
 *    no handler, nothing. So of the three places the acceptance names, one could not display the
 *    record at all. The ids were already in the payload (`metadata.planId` for a site visit,
 *    `metadata.visitId` for an office visit); nothing used them. This is the same shape of gap
 *    this codebase keeps producing: the server half shipped and read as finished.
 *
 *    Worth recording against FR03 too, which was reported done earlier: its acceptance includes
 *    "opening a timeline entry displays the original detail". That half was never built, and the
 *    FR03 slice only added the project filter. I did not flag it at the time.
 *
 * 2. PLANNED PURPOSE WAS INVISIBLE ON FIVE OF SIX TEMPLATES. `visit_plans.purpose` was rendered
 *    only inside `RoutineVisitPlanSection`, which exists for `routine_visit` alone, so on every
 *    other template the seller's stated reason for going was stored and never shown. The timeline
 *    carried only `report.purposes` - what was reported AFTERWARDS - so a visit with no report
 *    yet displayed as a visit with no purpose.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('the same record, from agency history too', () => {
  it('a site visit opens the shared detail route', () => {
    expect(eventHref({ type: 'visit', date: 'x', metadata: { planId: 'vp-1' } })).toBe('/visits/vp-1');
  });

  it('that route is the one every other entry point already uses', () => {
    // If this ever diverges, "the same record" stops being true by construction.
    expect(WEB('App.tsx')).toContain('<Route path="/visits/:id" element={<VisitDetailPage />} />');
    for (const page of ['MyDayPage.tsx', 'PlansPage.tsx', 'AgencyMatrixPage.tsx', 'AppointmentPage.tsx']) {
      expect(WEB('pages', page)).toContain('/visits/');
    }
  });

  it('an office visit opens the list page on that one record', () => {
    // It has no route of its own; `?open=` is how the list page shows a single visit.
    expect(eventHref({ type: 'office_visit', date: 'x', metadata: { visitId: 'ov-9' } }))
      .toBe('/office-visits?open=ov-9');
  });

  it('an id is URL-encoded, not pasted into a path', () => {
    expect(eventHref({ type: 'visit', date: 'x', metadata: { planId: 'a/b?c' } })).toBe('/visits/a%2Fb%3Fc');
    expect(eventHref({ type: 'office_visit', date: 'x', metadata: { visitId: 'a&b' } })).toBe('/office-visits?open=a%26b');
  });

  it('an entry with no id gets no link', () => {
    // A link that goes nowhere reads as a broken page; no link reads as an entry with no detail.
    expect(eventHref({ type: 'visit', date: 'x', metadata: {} })).toBeNull();
    expect(eventHref({ type: 'visit', date: 'x', metadata: { planId: '   ' } })).toBeNull();
    expect(eventHref({ type: 'visit', date: 'x' })).toBeNull();
    expect(eventHref({ type: 'office_visit', date: 'x', metadata: { visitId: null } })).toBeNull();
  });

  it('the entry kinds with no detail view stay inert', () => {
    for (const type of ['created', 'updated', 'assigned', 'booking', 'deposit', 'appointment', 'task', 'followup', 'conversation', 'lead']) {
      expect(eventHref({ type, date: 'x', metadata: { id: 'x', planId: 'x', visitId: 'x' } })).toBeNull();
    }
  });

  it('the timeline actually renders the link', () => {
    // The helper existing and nothing calling it is the state this whole item is about.
    const ui = WEB('components', 'AgencyTimeline.tsx');
    expect(ui).toContain('const href = eventHref(e);');
    expect(ui).toContain('component={RouterLink}');
    expect(ui).toContain('to={href}');
  });
});

describe('the office-visit deep link', () => {
  const ui = WEB('pages', 'OfficeVisitsPage.tsx');

  it('fetches the visit BY ID rather than hunting for it in the list', () => {
    // The list defaults to the last two days. A timeline entry from last month is not in it, so a
    // search would have failed silently - the link would simply do nothing.
    expect(ui).toContain("const openId = searchParams.get('open');");
    expect(ui).toContain('officeVisitsApi.get(openId)');
  });

  it('opens the detail view with what came back', () => {
    expect(ui).toContain('.then((v) => { if (!cancelled) { setDetail(v); setOpenErr(\'\'); } })');
  });

  it('says so when it cannot be opened', () => {
    expect(ui).toContain('That office visit could not be opened');
  });

  it('a late response cannot reopen a dialog the user closed', () => {
    expect(ui).toContain('let cancelled = false;');
    expect(ui).toContain('return () => { cancelled = true; };');
  });
});

describe('planned purpose and what was reported are different claims', () => {
  it('both are read, from their own fields', () => {
    const out = plannedVsActual({
      type: 'visit', date: 'x',
      metadata: { plannedPurpose: ['visit', 'training'], purposes: ['solve_problem'] },
    });
    expect(out.planned).toEqual(['visit', 'training']);
    expect(out.actual).toEqual(['solve_problem']);
  });

  it('a visit with no report yet still shows what was intended', () => {
    // This is the case the timeline used to render as a visit with no purpose at all.
    const out = plannedVsActual({ type: 'visit', date: 'x', metadata: { plannedPurpose: ['visit'] } });
    expect(out.planned).toEqual(['visit']);
    expect(out.actual).toEqual([]);
  });

  it('it survives whatever shape the metadata is in', () => {
    expect(plannedVsActual({ type: 'visit', date: 'x' })).toEqual({ planned: [], actual: [] });
    expect(plannedVsActual({ type: 'visit', date: 'x', metadata: { plannedPurpose: 'visit' } }).planned).toEqual([]);
    expect(plannedVsActual({ type: 'visit', date: 'x', metadata: { plannedPurpose: ['', '  ', 'visit'] } }).planned).toEqual(['visit']);
  });

  it('the server sends the PLAN\'s purpose, not only the report\'s', () => {
    const svc = SRC('agency', 'agency.service.ts');
    expect(svc).toContain('plannedPurpose: v.purpose ?? [],');
    expect(svc).toContain('purposes: v.report?.purposes ?? [],'); // the reported one, still there
  });

  it('the timeline labels them apart', () => {
    const ui = WEB('components', 'AgencyTimeline.tsx');
    expect(ui).toContain('Planned purpose:');
    expect(ui).toContain('Reported:');
  });
});

describe('participants reach the agency history', () => {
  const svc = SRC('agency', 'agency.service.ts');

  it('attendees are fetched', () => {
    expect(svc).toContain('attendees: { select: { employee: { select: { id: true, name: true } } } },');
  });

  it('and carried as names, with nothing missing turning into a blank', () => {
    expect(svc).toContain('.filter((n): n is string => !!n),');
  });

  it('the timeline shows them', () => {
    expect(WEB('components', 'AgencyTimeline.tsx')).toContain('Participants:');
  });
});

describe('planned purpose is visible before the visit, on every template', () => {
  const ui = WEB('pages', 'VisitDetailPage.tsx');

  it('it is in the header, which every template renders', () => {
    // It used to live only in RoutineVisitPlanSection, so five of six templates never showed it.
    expect(ui).toContain('Planned purpose: {plan.purpose!.map(purposeLabel).join(\', \')}');
  });

  it('the header sits above the template-specific flows', () => {
    const headerAt = ui.indexOf('Planned purpose: {plan.purpose');
    const flowAt = ui.indexOf('function RoutineVisitPlanSection');
    expect(headerAt).toBeGreaterThan(-1);
    expect(flowAt).toBeGreaterThan(headerAt);
  });

  it('the outcome is shown as its own, third thing', () => {
    expect(ui).toContain('Outcome: {plan.outcome.replace(/_/g, \' \')}');
  });

  it('labels come from PURPOSES, the list the editor already uses', () => {
    // Two maps for one set of keys is how the header and the Plan stage end up calling the same
    // purpose two different things.
    expect(ui).toContain('const hit = PURPOSES.find((pp) => pp.key === k);');
    expect(ui).not.toContain('const PURPOSE_LABELS');
  });
});
