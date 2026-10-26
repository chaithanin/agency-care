/**
 * FR09 — "show report history and which projects were presented or visited".
 *
 * ── What FR09 already had, and the one part the owner has settled ────────────
 *
 * FR09's long field list is almost entirely built: `languageTag`, `qualBudget`, `qualProject`,
 * `interestedProjects` (several, as asked), `qualUnitType`, `qualTimeline`, `qualPurpose`,
 * `source`, `onlineChannel`, `agencyId`, `tags`, `nextFollowUpAt` - and duplicates are flagged with
 * an override workflow.
 *
 * FR09 also asks for "budget/currency". That one is NOT a gap: budgets are RANGES in millions of
 * baht, which the owner decided on 2026-09-29 after reviewing the values one by one, and the
 * owner's 2026-10-08 decision on the three values that are not in baht is to leave them exactly as
 * typed. Adding a currency column would reintroduce the ambiguity those ranges removed and make
 * every band label wrong for a non-baht row. See common/budget-bands.ts - it is settled, not a
 * backlog item.
 *
 * So what was really missing is the last sentence: which projects this customer has been shown.
 *
 * ── Why it is derived, not stored ────────────────────────────────────────────
 *
 * The appointments already record it. A copy on the lead would be a second answer to the same
 * question, and the two would disagree the first time an appointment was edited.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  VISIT_PURPOSES, isDeadAppointment, projectsShownEmptyText, projectsShownTo, wasVisit,
  type ApptForProjects,
} from '../../src/customer-lead/projects-shown.rules';

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

const NAMES = { p1: 'Riverside', p2: 'Parkview', p3: 'Hilltop' };

const appt = (over: Partial<ApptForProjects> = {}): ApptForProjects => ({
  id: over.id ?? 'a1',
  apptDate: over.apptDate === undefined ? '2026-10-10' : over.apptDate,
  status: over.status ?? 'confirmed',
  purposes: over.purposes === undefined ? ['discussion'] : over.purposes,
  projectId: over.projectId === undefined ? 'p1' : over.projectId,
  projectIds: over.projectIds === undefined ? [] : over.projectIds,
  projectName: over.projectName === undefined ? null : over.projectName,
});

describe('FR09 · presented or visited', () => {
  it('a project discussed at the office is presented', () => {
    const [row] = projectsShownTo([appt()], NAMES);
    expect(row).toMatchObject({ projectId: 'p1', name: 'Riverside', how: 'presented', times: 1 });
  });

  it('a project the customer was taken to is visited', () => {
    const [row] = projectsShownTo([appt({ purposes: ['project_visit'] })], NAMES);
    expect(row.how).toBe('visited');
  });

  it('every visit purpose counts as a visit', () => {
    for (const p of VISIT_PURPOSES) expect(wasVisit([p])).toBe(true);
    expect(wasVisit(['discussion'])).toBe(false);
    expect(wasVisit(null)).toBe(false);
  });

  it('keeps the stronger reading when a project was both', () => {
    const rows = projectsShownTo([
      appt({ id: 'a1', apptDate: '2026-10-01', purposes: ['discussion'] }),
      appt({ id: 'a2', apptDate: '2026-10-05', purposes: ['project_visit'] }),
    ], NAMES);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ how: 'visited', times: 2, lastAt: '2026-10-05', lastApptId: 'a2' });
  });

  it('a later presentation does not demote a visit', () => {
    const rows = projectsShownTo([
      appt({ id: 'a1', apptDate: '2026-10-01', purposes: ['project_visit'] }),
      appt({ id: 'a2', apptDate: '2026-10-09', purposes: ['discussion'] }),
    ], NAMES);
    expect(rows[0].how).toBe('visited');
    // the date shown is the day of the visit, which is the fact somebody is looking for
    expect(rows[0].lastAt).toBe('2026-10-01');
  });

  it('visited projects come before presented ones, then newest first', () => {
    const rows = projectsShownTo([
      appt({ id: 'a1', projectId: 'p1', apptDate: '2026-10-01', purposes: ['discussion'] }),
      appt({ id: 'a2', projectId: 'p2', apptDate: '2026-10-02', purposes: ['project_visit'] }),
      appt({ id: 'a3', projectId: 'p3', apptDate: '2026-10-09', purposes: ['discussion'] }),
    ], NAMES);
    expect(rows.map((r) => r.name)).toEqual(['Parkview', 'Hilltop', 'Riverside']);
  });
});

describe('FR09 · what is counted', () => {
  it('takes all the projects on a project-visit appointment', () => {
    const rows = projectsShownTo([appt({ projectId: null, projectIds: ['p1', 'p2'], purposes: ['project_visit'] })], NAMES);
    expect(rows.map((r) => r.name).sort()).toEqual(['Parkview', 'Riverside']);
  });

  it('counts a project once per appointment, even when it is in both fields', () => {
    const rows = projectsShownTo([appt({ projectId: 'p1', projectIds: ['p1', 'p2'] })], NAMES);
    expect(rows.find((r) => r.name === 'Riverside')!.times).toBe(1);
  });

  it('shows a typed-in project when no master project was chosen', () => {
    const rows = projectsShownTo([appt({ projectId: null, projectName: 'Somewhere New' })], NAMES);
    expect(rows[0]).toMatchObject({ projectId: null, name: 'Somewhere New' });
  });

  it('ignores a typed-in name beside a chosen project, which would double-count it', () => {
    const rows = projectsShownTo([appt({ projectId: 'p1', projectName: 'Riverside' })], NAMES);
    expect(rows).toHaveLength(1);
    expect(rows[0].projectId).toBe('p1');
  });

  it('still shows a project whose name is unknown, labelled by its id', () => {
    const rows = projectsShownTo([appt({ projectId: 'p-gone' })], NAMES);
    expect(rows[0]).toMatchObject({ projectId: 'p-gone', name: 'p-gone' });
  });

  it('leaves out an appointment that did not happen', () => {
    for (const s of ['cancelled', 'Canceled', 'no_show', 'DELETED']) {
      expect(isDeadAppointment(s)).toBe(true);
      expect(projectsShownTo([appt({ status: s })], NAMES)).toEqual([]);
    }
  });

  it('copes with an appointment that has no date', () => {
    const rows = projectsShownTo([appt({ apptDate: null })], NAMES);
    expect(rows[0].lastAt).toBeNull();
  });

  it('says nothing at all when there is nothing to say', () => {
    expect(projectsShownTo([], NAMES)).toEqual([]);
  });
});

describe('FR09 · the empty text tells the seller which empty it is', () => {
  it('appointments but no project recorded', () => {
    expect(projectsShownEmptyText(3)).toContain('No project was recorded');
  });

  it('no appointments at all', () => {
    expect(projectsShownEmptyText(0)).toContain('No appointments yet');
  });
});

describe('FR09 · the wiring', () => {
  it('derives from the appointments, and skips deleted ones', () => {
    const svc = SRC('customer-lead', 'customer-lead.service.ts');
    const i = svc.indexOf('async projectsShown(');
    const body = svc.slice(i, i + 1400);
    expect(body).toContain('leadId: customerLeadId');
    expect(body).toContain('deletedAt: null');
    expect(body).toContain('projectsShownTo(appts, names)');
  });

  it('checks the caller may see the lead before answering', () => {
    // Still gated — through the customer-record rule since 2026-10-26, which is the same check plus
    // the people working one of that customer's deals. They can already read this in the deal.
    const svc = SRC('customer-lead', 'customer-lead.service.ts');
    const i = svc.indexOf('async projectsShown(');
    expect(svc.slice(i, i + 200)).toContain('assertCustomerRecordAccess');
  });

  it('is reachable, and under the lead it belongs to', () => {
    expect(SRC('customer-lead', 'customer-lead.controller.ts')).toContain("@Get(':id/projects-shown')");
  });

  it('nothing stores a copy of it on the lead', () => {
    // the point of deriving it: no second answer to the same question
    expect(SRC('customer-lead', 'customer-lead.service.ts')).not.toContain('projectsPresented');
  });
});

describe('FR09 · budget currency stays settled', () => {
  it('the budget bands are still the single budget vocabulary', () => {
    const bands = SRC('common', 'budget-bands.ts');
    expect(bands).toContain('BUDGET_BANDS');
    // no currency column was added to the lead: the owner reviewed the values and decided the
    // three non-baht ones are left as typed
    expect(SRC('customer-lead', 'customer-lead.service.ts')).not.toContain('budgetCurrency');
  });
});
