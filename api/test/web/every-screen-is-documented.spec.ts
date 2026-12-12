import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * A screen that exists is a screen the manuals and the assistant know about — or an explicit
 * exception with a reason (2026-11-07).
 *
 * `knowledge-fresh.spec.ts` guards the step from `docs/module-data.js` to the assistant's
 * reference: regenerate, and fail if the committed copy differs. It also checks that every path in
 * module-data appears in the reference. Both directions of THAT seam are held.
 *
 * Nothing held the seam before it. Nothing compared the app's own routes with module-data, so a
 * screen could be added to `App.tsx` and never reach the manual, the menu or the assistant, and no
 * test would notice. Measured when this was written: `App.tsx` declares 103 top-level routes with
 * no parameter, the menu knows 74 and module-data describes 77 — and 34 of those routes were in
 * NEITHER. Asked where to find any of them, the assistant answers about an app that does not have
 * them, which is a wrong answer rather than a missing one.
 *
 * This is the third guard this week whose claim was wider than its reach: #296 enforced the
 * lockfile in CI but not in the image that ships, #297 pinned "no page keeps its own notion of
 * today" against six named files while forty others did. The shape repeats, so the fix is the same
 * one: sweep the directory, and make every exception say why it is one.
 *
 * ── Why an allow-list and not 34 new manual entries ──────────────────────────
 *
 * Writing a description for a screen is product work, and a wrong one feeds the assistant a
 * confident wrong answer — worse than the silence it replaces. So this test does not invent copy.
 * It records each route that is not documented, with the reason it is not, in two kinds:
 *
 *   BY_DESIGN  — it is not a menu screen and never will be: an auth redirect, a deep-link landing
 *                page, a hub's sub-page reached by a link from that hub.
 *   PENDING    — a screen that exists, that nothing in the app links to, and that no manual
 *                describes. Reachable only by typing the address. Each needs a decision: put it on
 *                a menu, document it, or delete it. Until then it is at least VISIBLE here.
 *
 * The point of the list is that the next screen added without documenting it fails this test
 * instead of joining them quietly.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);

/** Top-level routes with no parameter — the ones a menu or a manual would name. */
function appRoutes(): string[] {
  const src = readFileSync(repo('web', 'src', 'App.tsx'), 'utf8');
  const all = [...src.matchAll(/<Route[^>]*\bpath="([^"]+)"/g)].map((m) => m[1]);
  return [...new Set(all.filter((p) => /^\/[A-Za-z0-9_-]+$/.test(p)))].sort();
}

/** Every path the menu offers, read out of Layout.tsx by the generators' own reader. */
function menuPaths(): string[] {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const menu = require(repo('docs', 'menu-data.js'));
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (!v) return;
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (typeof v === 'object') {
      const to = (v as { to?: unknown }).to;
      if (typeof to === 'string' && to.startsWith('/')) out.add(to.split('?')[0]);
      Object.values(v as Record<string, unknown>).forEach(walk);
    }
  };
  walk(menu.managerGroups); walk(menu.salesNav); walk(menu.staffNav);
  return [...out].sort();
}

/** Every screen the Module Reference, the role manuals and the assistant describe. */
function modulePaths(): string[] {
  // Comment lines go first: the file's docstring shows the tuple shape as
  // `['Label', '/path', 'description']`, which knowledge-fresh.spec.ts records reporting as a
  // missing screen the first time it was written.
  const data = readFileSync(repo('docs', 'module-data.js'), 'utf8')
    .split('\n').filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).join('\n');
  return [...new Set([...data.matchAll(/\['[^']+', '(\/[^']+)',/g)].map((m) => m[1]))].sort();
}

/**
 * Not a menu screen, and not meant to become one. Each line says what reaches it instead.
 */
const BY_DESIGN: Record<string, string> = {
  '/events': 'public guest registration page of the Events module (no staff login); the staff screens are /event-admin and /event-checkin',
  '/my-tickets': 'public guest ticket wallet of the Events module, opened from a LINE message',
  '/login': 'where api/client.ts sends a caller whose token has gone — not navigated to',
  '/profile': "the avatar menu in Layout.tsx, which is not one of the three navs",
  '/notifications': 'opened by the bell in NotificationCenter.tsx',
  '/line': 'landing page for a link inside the LINE app, not for in-app navigation',
  '/line-link': 'the same, for per-person account linking',
  '/line-connection': 'reached from Layout.tsx and PushBanner.tsx when a connection is missing',
  // the one staff page (owner, 2026-11-27): the old Users & Permissions address, kept for bookmarks,
  // redirects to the Employees page's "Accounts only" tab, which IS documented
  '/users': 'redirects to /employees?tab=accounts',
  // Folded legacy routes: the old URL stays alive so bookmarks and old links still land somewhere,
  // and FoldedRoute sends the visitor to the view that replaced it (`?legacy=1` still renders the
  // original). Documenting these as screens would describe the app as it was. All three found by
  // the regex below and NOT by a line-based grep, because `<Route` and its `path=` are on separate
  // lines here — which is why this test parses with a pattern that crosses newlines.
  '/site-visit-report': 'folded into /visits by FoldedRoute — a legacy URL, not a screen',
  '/visit-summary-report': 'folded into /visits by FoldedRoute — a legacy URL, not a screen',
  '/workflow-board': 'folded into /tasks by FoldedRoute — a legacy URL, not a screen',
  '/holdings': 'folded into /bookings/holding (the Holding tab of Booking) by FoldedRoute — a legacy URL, not a screen',
  '/closed-deals': 'folded into /bookings/sold (the Sold Deals tab of Booking) by FoldedRoute — a legacy URL, not a screen',
  // The Settings hub is a page OF links. Its targets are reachable and deliberately off the navs.
  '/booking-events': 'a Settings hub tile (SettingsPage.tsx)',
  '/calendar': 'a Settings hub tile (SettingsPage.tsx)',
  '/ctn-delivery': 'a Settings hub tile (SettingsPage.tsx)',
  '/daily-compliance-settings': 'a Settings hub tile (SettingsPage.tsx)',
  '/models': 'a Settings hub tile (SettingsPage.tsx)',
  '/pipeline': 'a Settings hub tile (SettingsPage.tsx)',
  '/posm': 'a Settings hub tile, and a link from InventoryPage.tsx',
  '/material-requests': 'the Marketing Materials tab of Agency Requests (/advertising, which is documented); its own address so a notification can open one request on the right tab',
  '/products': 'a Settings hub tile (SettingsPage.tsx)',
  '/route': 'a Settings hub tile (SettingsPage.tsx)',
  '/scheduling': 'a Settings hub tile (SettingsPage.tsx)',
};

/**
 * Screens that exist, that NOTHING in the app links to, and that no manual describes.
 *
 * Found 2026-11-07 by sweeping for `to="…"`, `to: '…'`, `nav(…)`, `navigate(…)` and `href=…`
 * across web/src — a search whose first version reported zero hits for `/deals` and `/reports`,
 * which are plainly on the menu, because it did not match the `{ to: '/x' }` object form the menu
 * is written in.
 *
 * Each needs one of three decisions from the owner: give it a menu entry, document it in
 * module-data.js, or delete the route and the page. This list is not an approval of anything.
 *
 * ── Decided 2026-11-28 ───────────────────────────────────────────────────────
 *
 * The owner decided the eighteen screens that were listed here are DOCUMENTED, not put on a menu
 * and not deleted. They are now `ADDRESS_ONLY` in docs/module-data.js, so the manuals and the
 * assistant describe them. Reading each route and page to write that turned up what the names did
 * not say: thirteen were already old addresses that redirect to a tab of a documented page,
 * /office-visits is linked from the agency timeline and CRM 360, and /activity-calendar and
 * /modern-dashboard are mock-ups showing sample content — which the entries say.
 *
 * The list is empty and the mechanism stays: a screen added to App.tsx without a menu entry or a
 * module-data line fails "NO route is undocumented" above until it is documented or listed here
 * with a reason, and the ceiling below stops the list growing back without anyone noticing.
 */
const PENDING_OWNER_DECISION: Record<string, string> = {};

describe('every screen in the app is documented, or says why it is not', () => {
  const routes = appRoutes();
  const menu = menuPaths();
  const described = modulePaths();
  const documented = new Set([...menu, ...described]);
  const excused = { ...BY_DESIGN, ...PENDING_OWNER_DECISION };

  it('CONTROL — all three lists are populated, so a diff between them means something', () => {
    // Every assertion below passes trivially if one of these collapses to nothing.
    expect(routes.length).toBeGreaterThan(90);
    expect(menu.length).toBeGreaterThan(60);
    expect(described.length).toBeGreaterThan(70);
  });

  it('CONTROL — they overlap heavily, so they are describing the SAME app', () => {
    // Without this, three lists of unrelated strings would also produce a tidy-looking diff.
    const inMenu = routes.filter((r) => menu.includes(r));
    const inDocs = routes.filter((r) => described.includes(r));
    expect(inMenu.length).toBeGreaterThan(60);
    expect(inDocs.length).toBeGreaterThan(60);
  });

  it('NO route is undocumented without an entry saying why', () => {
    const orphans = routes.filter((r) => !documented.has(r) && !(r in excused));
    // Listed, not counted: a count sends the reader back to find them again.
    expect(orphans).toEqual([]);
  });

  it('and the list cannot rot — every excused route still exists in App.tsx', () => {
    // This is what stops the allow-list outliving the routes it excuses, which is how a list like
    // this turns into a record of the app as it used to be.
    const gone = Object.keys(excused).filter((r) => !routes.includes(r));
    expect(gone).toEqual([]);
  });

  it('and nothing is excused that is already documented — no entry earns its place twice', () => {
    const redundant = Object.keys(excused).filter((r) => documented.has(r));
    expect(redundant).toEqual([]);
  });

  it('records how many screens are still waiting for a decision', () => {
    // Deliberately asserted as a ceiling, not an equality: this number should only ever fall. It
    // falls when a screen gets a menu entry, gets documented, or is deleted. It was 18 until the
    // owner's decision of 2026-11-28 documented all of them; a new entry here needs that ceiling
    // raised on purpose, in a diff someone reads.
    expect(Object.keys(PENDING_OWNER_DECISION).length).toBeLessThanOrEqual(0);
  });
});
