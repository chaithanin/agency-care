import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * "Open" on a feed item goes to that record, not to the list it lives in (2026-11-10).
 *
 * Owner: "เมื่อคลิก open แล้ว ให้ไปรายการนั้นเลย ไม่เข้าไปที่หน้ารวม."
 *
 * ── Why this was worse than it looked ───────────────────────────────────────
 *
 * The reported case was a Site Visit plan, which linked to `/plans`. That page initialises its
 * own range to today MINUS TWO DAYS and ignores `?from=`/`?to=`, so opening a plan from last week
 * did not merely fail to highlight it — the plan was not on the page at all. The reader is then
 * looking at a list that does not contain the thing they clicked, with nothing saying so.
 *
 * `feedDetail` had nine links and eight of them were lists, under a comment that claimed the
 * non-audit ones "point at the real work item". They did not.
 *
 * ── What this file pins ────────────────────────────────────────────────────
 *
 *   1. Every link carries an id. A hardcoded list path is the defect.
 *   2. Every link resolves against a route the app ACTUALLY declares — checked against
 *      `App.tsx`, not against a list typed here. A link to `/visits/:id` is only a fix because
 *      that route exists; `/deposits/:id` would have looked identical and 404'd.
 *   3. The query-param forms are only used on pages that READ that param.
 *   4. Deposits stays a list on purpose, and that stays visible rather than looking overlooked.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const SERVICE = readFileSync(repo('api', 'src', 'home', 'home.service.ts'), 'utf8');
const APP = readFileSync(repo('web', 'src', 'App.tsx'), 'utf8');

/** Comments in the service discuss `/plans` and `/deposits`; assertions must not land on prose. */
const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<!:)\/\/.*$/gm, '');
const CODE = strip(SERVICE);

/** Every link `feedDetail` and the feed builder can hand the dialog. */
const links = [...CODE.matchAll(/link(?::|\s*=)\s*(?:[^`'\n]*\?\s*)?[`']([^`'$]*)(\$\{[^}]+\})?([^`']*)[`']/g)]
  .map((m) => `${m[1]}${m[2] ? ':id' : ''}${m[3]}`);

/** Route paths App.tsx declares, with :params normalised. */
const routes = [...APP.matchAll(/path="([^"]+)"/g)].map((m) => m[1].replace(/:[A-Za-z]+/g, ':id'));

describe('CONTROL — the sweeps found the real files', () => {
  it('the service really contains feedDetail and a set of links', () => {
    expect(CODE).toContain('async feedDetail(');
    expect(links.length).toBeGreaterThanOrEqual(9);
  });

  it('and App.tsx really contains the routes', () => {
    expect(routes.length).toBeGreaterThan(80);
    expect(routes).toContain('/visits/:id');   // +control: a route known to exist
    expect(routes).not.toContain('/zzz-nope'); // -control: not matching everything
  });
});

describe('every feed link points at one record', () => {
  // `/deposits` is the one deliberate exception — see the note on it in the service.
  const LIST_ONLY_ON_PURPOSE = ['/deposits'];

  it('no link is a bare list path', () => {
    const bare = links.filter((l) => !l.includes(':id') && !LIST_ONLY_ON_PURPOSE.includes(l));
    expect(bare).toEqual([]);
  });

  it('CONTROL — and the exception is still there, not quietly "fixed" into a dead URL', () => {
    // DepositTrackingPage reads no id from the URL. A link with one would look fixed and behave
    // exactly as it does now, which is the worse outcome.
    expect(links).toContain('/deposits');
    expect(readFileSync(repo('web', 'src', 'pages', 'DepositTrackingPage.tsx'), 'utf8'))
      .not.toMatch(/searchParams\.get\(|sp\.get\(/);
  });

  it('the Site Visit plan case the owner reported goes to the plan', () => {
    expect(CODE).toContain('link = `/visits/${a.entityId}`');
    expect(CODE).not.toContain("link = '/plans'");
  });

  it('a check-in and a visit report both open the plan they belong to', () => {
    // Both needed the plan's id adding to their select; without it this silently became
    // `/visits/undefined`.
    expect(CODE).toContain('link: c.visitPlan?.id ? `/visits/${c.visitPlan.id}` : \'/plans\'');
    expect(CODE).toContain('link: r.visitPlan?.id ? `/visits/${r.visitPlan.id}` : \'/plans\'');
    expect(CODE.match(/visitPlan: \{ select: \{ id: true/g) ?? []).toHaveLength(2);
  });
});

describe('every link resolves to a route the app declares', () => {
  /** `/a/b?x=1` and `/a/b#c` both resolve on the path alone. */
  const pathOf = (l: string) => l.split(/[?#]/)[0];

  it('each path form exists in App.tsx', () => {
    const missing = [...new Set(links.map(pathOf))].filter((p) => !routes.includes(p));
    expect(missing).toEqual([]);
  });

  it('CONTROL — a plausible-looking path that does NOT exist is caught', () => {
    // The point of checking against App.tsx rather than a list typed here: `/deposits/:id` reads
    // exactly like the others and would 404.
    expect(routes).not.toContain('/deposits/:id');
    expect(routes).not.toContain('/office-visits/:id');
  });
});

describe('a query-param link is only used where the page reads that param', () => {
  const page = (f: string) => readFileSync(repo('web', 'src', 'pages', f), 'utf8');

  it('?open= on deals and office visits — both read it', () => {
    expect(links).toContain('/deals?open=:id');
    expect(links).toContain('/office-visits?open=:id');
    expect(page('DealsPage.tsx')).toContain("sp.get('open')");
    expect(page('OfficeVisitsPage.tsx')).toContain("searchParams.get('open')");
  });

  it('?id= on the announcement feed — it reads it', () => {
    expect(links).toContain('/news?id=:id');
    expect(page('NewsFeedPage.tsx')).toContain("sp.get('id')");
  });

  it('CONTROL — the page that ignores its query string gets no query link', () => {
    // ActivityPlanPage (`/plans`) reads neither dates nor an id from the URL, which is exactly
    // why the fix was a different route and not `/plans?open=`.
    const plans = page('ActivityPlanPage.tsx');
    expect(plans).not.toMatch(/searchParams\.get\(|sp\.get\(/);
    expect(links.filter((l) => l.startsWith('/plans?'))).toEqual([]);
  });
});
