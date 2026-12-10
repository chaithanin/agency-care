import { readFileSync } from 'fs';
import { join } from 'path';
import { pageEntityOf } from '../../../web/src/utils/activityHistory';

/**
 * The third batch of the owner's 2026-11-26 requests: task types (#2), CRM 360° date search (#5),
 * the Leads board card (#7), activity history (#8), agency requests (#12), course attendees (#16).
 */
const web = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const api = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');

describe('task types (#2)', () => {
  const types = web('utils', 'taskTypes.ts');

  it('the four the owner asked for, with `visit` renamed but its key kept for the reports', () => {
    expect(types).toContain("{ key: 'visit', label: 'Visit agency office' }");
    expect(types).toMatch(/key: 'visit_us', label: 'Visit us/);
    expect(types).toContain("{ key: 'event_invite', label: 'Invitation for party or event' }");
    expect(types).toContain("{ key: 'coffee_meal', label: 'Coffee / meal with agency' }");
    // the reports count tag = 'visit' — the stored key must not move
    expect(types).not.toMatch(/key: 'visit_agency_office'/);
  });

  it('one list: the three pickers that had their own copies now read it', () => {
    for (const f of [web('components', 'CreateWorkflowDialog.tsx'), web('pages', 'WorkflowsPage.tsx'), web('pages', 'TasksPage.tsx')]) {
      expect(f).toContain("from '../utils/taskTypes'");
      expect(f).not.toMatch(/const (TASK_)?TAGS = \['/);
    }
  });
});

describe('CRM 360° from–to search (#5)', () => {
  const page = web('pages', 'Crm360FlowPage.tsx');

  it('a visible From / To with a Search button, applied once — not a reload per keystroke', () => {
    expect(page).toMatch(/aria-label="From date"/);
    expect(page).toMatch(/aria-label="To date"/);
    expect(page).toMatch(/onSubmit=\{\(e: React\.FormEvent\) => \{ e\.preventDefault\(\); if \(valid\) onChange\('custom', f, t\); \}\}/);
    expect(page).toMatch(/>Search<\/Button>/);
  });

  it('the presets count days in Bangkok, not in UTC', () => {
    const filter = page.slice(page.indexOf('function DateFilter('), page.indexOf('function DateFilter(') + 3000)
      .replace(/\/\/.*$/gm, ''); // the comment explaining the old bug names it
    expect(filter).not.toContain('toISOString');
    expect(filter).toContain('businessToday()');
  });
});

describe('Leads board card (#7)', () => {
  const svc = api('deals', 'deals.service.ts');

  it('each card carries when the customer was added and its latest visit — photos and report', () => {
    expect(svc).toMatch(/createdAt: d\.createdAt,\s*latestVisit: latestVisitOf\(d\),/);
    expect(svc).toMatch(/OR: \[\{ bookingId: \{ in: dealIds \} \}/);
    expect(svc).toMatch(/photos: photoUrls\(v\.photos, 3\)/);
    expect(svc).toMatch(/deletedAt: null/);
  });

  it('the deal\'s own visit before the customer\'s', () => {
    expect(svc).toMatch(/visitByDeal\.get\(d\.id\) \?\? \(d\.leadId \? visitByLead\.get\(d\.leadId\) : undefined\)/);
  });

  it('the card shows date AND time, in Bangkok', () => {
    const page = web('pages', 'DealsPage.tsx');
    expect(page).toMatch(/fmtDateTime = .*hour: '2-digit', minute: '2-digit'.*timeZone: 'Asia\/Bangkok'/);
    // since 2026-12-10 with 'Today' and 'Yesterday' for the two latest days (components/deal/DealCardFacts.tsx)
    expect(page).toContain('<DealAdded at={d.createdAt} />');
    expect(web('components', 'deal', 'DealCardFacts.tsx')).toContain('Added {whenText(at)}');
    expect(page).toMatch(/<PhotoStrip photos=\{d\.latestVisit\.photos\}/);
  });
});

describe('activity history from every page (#8)', () => {
  const drawer = web('components', 'ActivityHistoryDrawer.tsx');

  it('reads the existing audit log, and only for the roles that route already allows', () => {
    // paged since 2026-11-30 ("Load more"), so the response's total is read as well
    expect(drawer).toContain("api.get<{ logs: LogRow[]; total: number }>('/audit-logs'");
    expect(drawer).toMatch(/AUDIT_ROLES = \['manager', 'super_admin', 'admin'\]/);
    expect(drawer).toMatch(/if \(!can\(user, AUDIT_ROLES\)\) return null;/);
    const ctl = api('audit-logs', 'audit-logs.controller.ts');
    expect(ctl).toMatch(/@Get\(\)\s*@Roles\('manager', 'super_admin', 'admin'\)/);
  });

  it('is in the top bar, so it is on every page', () => {
    expect(web('components', 'Layout.tsx')).toContain('<ActivityHistoryButton />');
  });

  it('the Leads board opens on deal changes', () => {
    // The map moved to utils/activityHistory.ts and now covers every route (2026-11-30,
    // api/test/web/activity-history-every-page.spec.ts) - asked here by behaviour, not by text.
    expect(pageEntityOf('/deals')?.entities).toContain('deal');
    expect(pageEntityOf('/deals')?.label).toBe('Leads');
  });
});

describe('agency requests to several people (#12)', () => {
  const dialog = web('components', 'agency', 'AgencyRequestDialog.tsx');

  it('one task per person, made like every task, which notifies the assignee', () => {
    // the server makes them since 2026-12-08, so they can be listed as one request: task/agency-team-requests.spec.ts
    expect(dialog).toMatch(/teamRequestsApi\.send\(\{[\s\S]{0,320}assigneeIds: people\.map\(\(p\) => p\.id\),/);
    expect(api('task', 'task.service.ts')).toMatch(/for \(const employeeId of ids\) \{[\s\S]{0,600}await this\.create\(user, \{/);
    expect(api('task', 'task.service.ts')).toMatch(/await this\.notifyAssignment\(created, assigneeIds, callerEmp\.id\);/);
  });

  it('a partial failure keeps only the people it did not reach, so Send again does not duplicate', () => {
    expect(dialog).toMatch(/const missed = people\.filter\(\(p\) => sent\.failed\.some\(\(f\) => f\.employeeId === p\.id\)\);\s*setPeople\(missed\);/);
  });

  it('on the page, and on every row', () => {
    const page = web('pages', 'AgencyApprovalsPage.tsx');
    expect(page).toContain('onClick={() => setRequestFor(null)}>New request</Button>');
    // the rows are the combined list's since 2026-12-10, where the agency's name is `agencyName`
    expect(page).toContain('onClick={() => setRequestFor({ id: r.id, name: r.agencyName })}');
  });
});

describe('course attendees and pass / fail (#16)', () => {
  const svc = api('training-test', 'training-test.service.ts');

  it('guarded like assigning, and a pass is never taken away by a later fail', () => {
    expect(svc).toMatch(/async attendees\(actor: Actor, courseId: string\) \{\s*await this\.assertContentOwner\(actor, 'see who attends a course'\);/);
    expect(svc).toMatch(/const passed = mine\.some\(\(a\) => a\.passed\);/);
  });

  it('someone who took it without being added is still listed', () => {
    expect(svc).toMatch(/new Set\(\[\.\.\.assignments\.map\(\(a\) => a\.employeeId\), \.\.\.attempts\.map\(\(a\) => a\.employeeId\)\]\)/);
  });

  it('the page adds attendees through the existing assign route — with the course, and later', () => {
    const page = web('pages', 'TrainingTestPage.tsx');
    expect(page).toMatch(/await trainingTest\.assign\(created\.id, attendees\.map\(\(a\) => a\.id\), attendDue\)/);
    expect(page).toMatch(/await trainingTest\.assign\(course\.id, adding\.map\(\(e\) => e\.id\), due\)/);
    expect(web('api', 'trainingTest.ts')).toContain('`/training-test/courses/${id}/assign`');
  });
});
