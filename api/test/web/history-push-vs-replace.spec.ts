import * as fs from 'fs';
import * as path from 'path';

/**
 * "Go backwards and forwards is not functioning" — reported 2026-10-26.
 *
 * Switching a tab wrote its state over the current history entry instead of adding one, so Back
 * never returned you to the tab you had been reading: it left the page altogether. `HubTabs` is
 * shared by Reports, Agency, AI and Venio, so one line decided it for four hubs at once, and
 * Activity Plan, People Master and the Appointment view switch each had their own copy.
 *
 * What must NOT change: a filter box synced to the URL on every keystroke. Pushing there would
 * leave one history entry per character typed, and Back would walk the search box backwards one
 * letter at a time. Those stay `replace` deliberately — this is a distinction, not a sweep.
 *
 * The same goes for clearing a one-shot parameter after acting on it (`?new=1`, `?open=`, `?id=`,
 * `?appointment=`): pushing would make Back re-open the dialog that was just closed.
 */
const web = (...p: string[]) => path.join(__dirname, '..', '..', '..', 'web', 'src', ...p);
const read = (...p: string[]) => fs.readFileSync(web(...p), 'utf8');

const HUB = read('components', 'HubTabs.tsx');
const ACTIVITY = read('pages', 'ActivityPlanPage.tsx');
const PEOPLE = read('pages', 'PeopleMasterPage.tsx');
const APPOINTMENT = read('pages', 'AppointmentPage.tsx');
const VISITS = read('pages', 'VisitsPage.tsx');
const CUSTOMERS = read('pages', 'CustomerManagementPage.tsx');

describe('switching a tab adds a history entry', () => {
  it('the shared hub tabs, which four pages use', () => {
    const onChange = HUB.slice(HUB.indexOf('onChange={(_, v)'), HUB.indexOf('sx={{ mb: 2'));
    expect(onChange).toMatch(/setSp\(n\)/);
    expect(onChange).not.toMatch(/replace: true/);
  });

  it('Activity Plan — the Visit Plans / Office Visits tabs', () => {
    const setTab = ACTIVITY.slice(ACTIVITY.indexOf('const setTab'), ACTIVITY.indexOf('const setTab') + 320);
    expect(setTab).toMatch(/setParams\(next\);/);
    expect(setTab).not.toMatch(/replace: true/);
  });

  it('People Master', () => {
    expect(PEOPLE).toMatch(/const setTab = \(k: Kind\) => \{[^}]*setSp\(n\); \};/);
  });

  it('the Appointment view switch', () => {
    const at = APPOINTMENT.indexOf('const changeView =');
    expect(at).toBeGreaterThan(-1);
    const change = APPOINTMENT.slice(at, at + 400);
    expect(change).toMatch(/p\.set\('view', v\); return p; \}\);/);
  });
});

describe('what deliberately still replaces', () => {
  it('a filter synced on every keystroke — one entry per character is worse than none', () => {
    // The visits filters go into the address through usePageState (2026-12-24), which replaces the
    // entry it is on, a moment after the last keystroke.
    expect(VISITS).toContain("usePageState('visits.search', '', { url: 'search' })");
    const MEMORY = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'web', 'src', 'utils', 'navMemory.ts'), 'utf8');
    expect(MEMORY).toMatch(/navigateFn\(\{ pathname: job\.path, search, hash: window\.location\.hash \}, \{ replace: true/);
  });

  it('the shared filter helper on the customers list', () => {
    const setParam = CUSTOMERS.slice(CUSTOMERS.indexOf('const setParam = (k: string'), CUSTOMERS.indexOf('const setParam = (k: string') + 320);
    expect(setParam).toMatch(/replace: true/);
  });

  it('clearing a one-shot parameter after acting on it', () => {
    // pushing here would make Back re-open the dialog that was just closed
    expect(APPOINTMENT).toMatch(/p\.delete\('appointment'\); return p; \}, \{ replace: true \}\)/);
    expect(CUSTOMERS).toMatch(/q\.delete\('new'\); setSp\(q, \{ replace: true \}\)/);
  });
});

describe('and nothing navigates by reloading the page', () => {
  it('except signing out and the error boundary, which mean to', () => {
    const offenders: string[] = [];
    const dir = web('pages');
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.tsx')) continue;
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const line of src.split('\n')) {
        // `tel:` / `sms:` / `mailto:` links are not navigation inside the app
        if (/window\.location\.href\s*=/.test(line) && !/tel:|sms:|mailto:/.test(line)) {
          offenders.push(`${f}: ${line.trim().slice(0, 80)}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
