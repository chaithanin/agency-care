import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * FR03 - filter the agency timeline by project (2026-10-12).
 *
 * The rest of FR03 turned out to be done already, which is worth recording because the estimate
 * said otherwise. `GET /agencies/:id/timeline` has always accepted `from`, `to`, `type` and
 * `employeeId`, and `AgencyTimeline` has always SENT all four with controls for each - so period,
 * category and seller were never missing. Attribution after a reassignment was also already right:
 * the timeline joins `visitPlan.employee`, which is stored per plan and does not move when an
 * agency changes hands.
 *
 * Only project was absent, and it is the awkward one.
 *
 * ── Why a project filter is not simply another parameter ──────────────────────
 *
 * Of the twelve kinds of event on this timeline, FOUR can have a project: booking, appointment,
 * office_visit and lead. The other eight - created, updated, assigned, visit, deposit, followup,
 * task, conversation - have no project anywhere in their data.
 *
 * So choosing a project legitimately removes most of the page. That is correct and it is also
 * surprising, which is the combination that gets reported as a bug. The response therefore carries
 * the count before the filter, and the screen says which kinds the filter can apply to. A control
 * that silently empties a page teaches people the page is broken.
 */

const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');

describe('the parameter exists end to end', () => {
  it('the controller accepts it', () => {
    const ctrl = SRC('agency', 'agency.controller.ts');
    expect(ctrl).toContain("@Query('project') project?: string,");
    expect(ctrl).toContain('{ from, to, type, employeeId, project }');
  });

  it('the service takes it', () => {
    expect(SRC('agency', 'agency.service.ts')).toContain('project?: string }, user?: RequestUser)');
  });

  it('the page SENDS it - the half that is usually missing', () => {
    // A parameter an endpoint accepts and a page never sends is the failure mode this project has
    // been bitten by before: the screen looks plausible and the filter does nothing.
    const ui = WEB('components', 'AgencyTimeline.tsx');
    expect(ui).toContain('if (project) params.project = project;');
    expect(ui).toContain('types, employeeId, project]'); // and reloads when it changes
  });
});

describe('events that can carry a project now do', () => {
  const svc = SRC('agency', 'agency.service.ts');

  it('appointment passes its project through', () => {
    expect(svc).toContain('project: a.projectName ?? null');
  });

  it('office visit resolves its project id to a name', () => {
    // The row stores an id; the timeline shows names, so the ids are looked up once.
    expect(svc).toContain('const ovProjectMap = new Map<string, string>(');
    expect(svc).toContain('project: o.projectId ? ovProjectMap.get(o.projectId) ?? null : null');
  });

  it('the lookup tolerates the project table being unreadable', () => {
    expect(svc).toContain(".catch(() => [] as { id: string; name: string }[])");
  });
});

describe('the filter matches on the project, not on text anywhere', () => {
  const svc = SRC('agency', 'agency.service.ts');

  it('compares the metadata project, trimmed and case-insensitively', () => {
    expect(svc).toContain("out.filter((e) => String(e.metadata?.project ?? '').trim().toLowerCase() === want)");
  });

  it('an event with no project does not match', () => {
    // `?? ''` then compared to a non-empty want: nothing without a project can equal it.
    expect(svc).toContain("String(e.metadata?.project ?? '')");
  });
});

describe('the surprise is reported rather than left to be discovered', () => {
  const svc = SRC('agency', 'agency.service.ts');
  const ui = WEB('components', 'AgencyTimeline.tsx');

  it('the response says how many events there were before the filter', () => {
    expect(svc).toContain('totalBeforeProject: beforeProject');
  });

  it('the picker list is built BEFORE the filter runs', () => {
    // Otherwise choosing a project empties the very control that chose it, and there is no way
    // back except reloading the page.
    const listAt = svc.indexOf('const projectsOnTimeline');
    const filterAt = svc.indexOf('if (filters?.project) {');
    expect(listAt).toBeGreaterThan(-1);
    expect(filterAt).toBeGreaterThan(listAt);
  });

  it('the picker is driven by what is actually on this timeline', () => {
    expect(svc).toContain('projects: projectsOnTimeline');
    expect(ui).toContain('setProjects(r.data?.projects ?? [])');
  });

  it('the screen says what the filter can and cannot reach', () => {
    expect(ui).toContain('Project applies to bookings,');
    expect(ui).toContain('other entries have no project recorded');
  });

  it('it says so only while a project is chosen', () => {
    expect(ui).toContain('{!!project && (');
  });

  it('Clear clears it too', () => {
    expect(ui).toContain("setEmployeeId(''); setProject('');");
  });
});

describe('a 403 caller in the same file was fixed while here', () => {
  it('the timeline uses the open employees picker', () => {
    // `/employees` is @Roles('admin','closer'); this component is on a page everyone can open,
    // and it was one of the two callers left over from the earlier picker sweep.
    const ui = WEB('components', 'AgencyTimeline.tsx');
    expect(ui).toContain("api.get<Emp[]>('/employees/options')");
    expect(ui).not.toContain("api.get<Emp[]>('/employees')");
  });
});
