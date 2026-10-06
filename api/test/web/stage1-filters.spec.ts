import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The last of the management document's stage-1 items (owner, 2026-10-06).
 *
 * Two of the four turned out to be HALF BUILT: the server for both the Training date range (#87)
 * and the Onboarding date range (#21) was written on 2026-10-02 and never reachable, because the
 * page sent neither value. A feature in that state is worse than a missing one — it passes a code
 * read, it has a comment explaining its own rules, and no caller.
 *
 * So what is pinned here is that each page actually SENDS what its endpoint accepts, and reloads
 * when it changes. Both halves of that have the same silent failure: the value is built but never
 * sent, or sent but the effect never re-runs — the fault that hid in the Closed Deals project
 * filter until someone noticed the list was not changing.
 */

const read = (...parts: string[]) =>
  readFileSync(join(__dirname, '..', '..', ...parts), 'utf8').replace(/\s+/g, ' ');

/**
 * The dependency list of a named hook call, as an array of identifiers.
 *
 * Two shapes occur in this codebase and both are real: `useEffect(() => { … }, [a, b])` ends its
 * body with a brace, and `useEffect(load, [a, b])` passes the function by name and has none. The
 * first version of this helper only matched the brace form and reported an empty list for the
 * other, failing a test while the page was correct — so it accepts either.
 */
const depsOf = (src: string, decl: string) => {
  const withBody = new RegExp(`${decl}[\\s\\S]*?\\}, \\[([^\\]]*)\\]\\)`);
  const byName = new RegExp(`${decl}\\s*\\[([^\\]]*)\\]\\)`);
  const list = withBody.exec(src)?.[1] ?? byName.exec(src)?.[1] ?? '';
  return list.split(',').map((d) => d.trim()).filter(Boolean);
};

describe('#87 — the Training date range reaches the server', () => {
  const page = read('..', 'web', 'src', 'pages', 'TrainingPage.tsx');
  const controller = read('src', 'training', 'training.controller.ts');

  it('the endpoint accepts from and to', () => {
    expect(controller).toContain("@Query('from') from?: string");
    expect(controller).toContain("@Query('to') to?: string");
  });

  it('the page sends them', () => {
    expect(page).toContain("params.set('from', dateFrom)");
    expect(page).toContain("params.set('to', dateTo)");
  });

  it('sends each side only when it is set, because half a range still narrows', () => {
    expect(page).toContain("if (dateFrom) params.set('from', dateFrom);");
    expect(page).toContain("if (dateTo) params.set('to', dateTo);");
  });

  it('reloads when either date changes', () => {
    // Without this the dates would sit in the boxes and the list would never move.
    const deps = depsOf(page, 'useEffect\\(\\(\\) => \\{ load\\(\\);');
    expect(deps).toContain('dateFrom');
    expect(deps).toContain('dateTo');
  });

  it('counts the last day in full, on the server', () => {
    // A range ending 31 Jan must include 31 January. `lt: to + 1 day` is how that is done without
    // depending on the time of day stored on the record.
    expect(controller).toContain('lt: new Date(t.getTime() + 86400000)');
  });
});

describe('#21 — the Onboarding date range reaches the server', () => {
  const page = read('..', 'web', 'src', 'components', 'onboarding', 'OnboardingDashboard.tsx');
  const service = read('src', 'agency-onboarding', 'agency-onboarding.service.ts');

  it('the page sends from and to', () => {
    expect(page).toContain('from: from || undefined, to: to || undefined,');
  });

  it('reloads when either date changes', () => {
    const deps = depsOf(page, 'useEffect\\(load,');
    expect(deps).toContain('from');
    expect(deps).toContain('to');
  });

  it('says on screen that the range filters on last activity', () => {
    // The server's rule is that an onboarding which has never moved belongs to no date and is left
    // out of a range. A reader cannot be expected to deduce that from an empty list.
    expect(page).toContain('Filtering on last activity.');
    expect(service).toContain('const at = i.lastActivityAt ? new Date(i.lastActivityAt) : null; if (!at) return false;');
  });
});

describe('#36 — rescheduling a task from the notification about it', () => {
  const schema = read('prisma', 'schema.prisma');
  const boot = read('src', 'prisma', 'prisma.service.ts');
  const workflow = read('src', 'workflow', 'workflow.service.ts');
  const control = read('..', 'web', 'src', 'components', 'TaskDueQuickEdit.tsx');
  const page = read('..', 'web', 'src', 'pages', 'NotificationsPage.tsx');

  it('the notification can name one record, and both columns are nullable', () => {
    // Nullable and not backfilled: notifications already sent do not know what they referred to.
    expect(schema).toContain('refType String? @map("ref_type")');
    expect(schema).toContain('refId String? @map("ref_id")');
  });

  it('the columns are added on boot, additively', () => {
    expect(boot).toContain('ALTER TABLE "in_app_notifications" ADD COLUMN IF NOT EXISTS "ref_type" TEXT');
    expect(boot).toContain('ALTER TABLE "in_app_notifications" ADD COLUMN IF NOT EXISTS "ref_id" TEXT');
  });

  it('the producer that knows one task sets the reference', () => {
    expect(workflow).toContain("...(taskId ? { refType: 'task', refId: taskId } : {}),");
  });

  it('sets it only when there IS one task', () => {
    // The conditional spread is the whole point: a digest covering several tasks must leave the
    // reference null so no single task is implied.
    expect(workflow).toContain('taskId ?');
  });

  it('the control appears only on a notification that names one task', () => {
    expect(page).toContain("{n.refType === 'task' && n.refId && ( <TaskDueQuickEdit taskId={n.refId}");
  });

  it('saves through the existing task endpoint, so the existing permission rule applies', () => {
    // PATCH /tasks/:id already refuses a task that is not yours when the active role is sales.
    // Re-implementing that rule in the browser would be a second copy of it, free to drift.
    expect(control).toContain('await api.patch(`/tasks/${taskId}`, { dueDate: date });');
  });

  it('shows a refusal in place rather than only as a toast', () => {
    // The person is standing in their notifications; a toast that vanishes leaves them unsure.
    expect(control).toContain('setErr(errMsg(e));');
    expect(control).toContain('helperText={err || undefined}');
  });

  it('stops its clicks reaching the row, which navigates away', () => {
    expect(control).toContain('onClick={(e) => e.stopPropagation()}');
    expect(control).toContain('onClick={(e) => { e.stopPropagation(); setOpen(true); }}');
  });
});

describe('#133/#134 — Agency Acquisition search and date range', () => {
  const page = read('..', 'web', 'src', 'pages', 'AgencyAcquisitionPage.tsx');

  it('was already built, and the filter bar covers every tab', () => {
    // Recorded here because my own notes listed this as outstanding when it had been done on
    // 2026-10-02. A test is a better memory than a note.
    expect(page).toContain('One filter bar for every tab');
    expect(page).toContain('Recorded from');
  });

  it('the filter bar sits ABOVE the tabs, so it cannot belong to only one of them', () => {
    expect(page.indexOf('One filter bar for every tab')).toBeLessThan(page.indexOf('<Tab label="📊 Dashboard" />'));
  });
});
