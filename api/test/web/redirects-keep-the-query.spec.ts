import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

/**
 * No in-app link may carry a query to a route that throws it away (2026-11-09).
 *
 * ── What went wrong ─────────────────────────────────────────────────────────
 *
 * `utils/timelineEvents.ts` sends an office-visit entry to `/office-visits?open=<id>`, and
 * `OfficeVisitsPage` reads `?open=` and fetches exactly that visit — it even has a branch that
 * says so when the visit is gone, "instead of leaving the page looking like the link was ignored".
 *
 * For a manager the route never reached that page. `App.tsx` splits into two route tables on
 * `isManager`, and the manager half answered `/office-visits` with
 *
 *     <Navigate to="/plans?tab=office" replace />
 *
 * whose `to` is a fixed string. The `open` parameter was discarded, so clicking ONE activity in
 * the agency timeline landed on the FULL list with nothing opened. The owner reported it as "it
 * takes us to all activities page together". A salesperson clicking the same entry got the right
 * visit, because the other branch renders the page directly — one click, two behaviours, decided
 * by who clicked. (`agency-care-two-rules-one-person` again, this time as two route tables.)
 *
 * ── Why a sweep and not an assertion about this one route ───────────────────
 *
 * There are a dozen more routes that redirect with a hard-coded query and would drop an incoming
 * one the same way: /kpi, /analytics, /auto-assign, /agency-scores, /ai-*, /venio-* and friends.
 * Measured when this was written, NOTHING links to any of them with a query, so they are latent
 * rather than broken, and rewriting twelve routes nobody is hurting would be change for its own
 * sake.
 *
 * So the invariant is the pairing, not either side: a redirect may discard a query, and a link may
 * carry one, but not both ends of the same path. Add a link with a query to any of those twelve
 * and this test fails with the pair named.
 *
 * `FoldedRoute` is the fix, already used by three other folded pages: it takes `preset` for the
 * query the destination needs and `carry` for the keys to pass straight through.
 */

const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const APP = repo('web', 'src', 'App.tsx');

/** Paths answered by a bare `<Navigate>` whose `to` already contains a query string. */
function discardsIncomingQuery(): string[] {
  const src = readFileSync(APP, 'utf8');
  const found = new Set<string>();
  // One route element, on one line: path="/x" ... <Navigate to="/y?z" />
  const re = /<Route\s+path="(\/[^"]+)"\s+element={<Navigate\s+to="\/[^"]*\?[^"]*"/g;
  for (const m of src.matchAll(re)) found.add(m[1]);
  return [...found].sort();
}

const WEB_SRC = repo('web', 'src');

function webFiles(dir = WEB_SRC, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) webFiles(full, out);
    else if (/\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

/**
 * Router paths the app links to WITH a query, excluding calls to the backend.
 *
 * The discriminator is the line, not the path: `/agency-scores?year=` inside `api.get(...)` is a
 * BACKEND url that happens to spell the same thing as a screen. Dropping those by hand is what a
 * first pass of this check did; doing it here keeps the rule in one place.
 */
function linkedWithQuery(paths: string[]): Array<{ path: string; where: string }> {
  const hits: Array<{ path: string; where: string }> = [];
  for (const file of webFiles()) {
    if (file === APP) continue; // the route table itself
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (/\bapi\.(get|post|patch|put|delete)\b|Api\.(get|post|patch|put|delete)\b/.test(line)) return;
      for (const p of paths) {
        if (line.includes(`${p}?`)) hits.push({ path: p, where: `${file.replace(WEB_SRC, 'web/src')}:${i + 1}` });
      }
    });
  }
  return hits;
}

describe('a redirect never swallows a query somebody is sending it', () => {
  const discarding = discardsIncomingQuery();

  it('CONTROL — the route parser found the redirect routes, so a diff means something', () => {
    // If this collapses to [], every assertion below passes for free.
    expect(discarding.length).toBeGreaterThanOrEqual(10);
    expect(discarding.every((p) => p.startsWith('/'))).toBe(true);
  });

  it('CONTROL — the link scanner sees real in-app links', () => {
    // `/office-visits?open=` in utils/timelineEvents.ts is the link this test was written for.
    // If the scanner cannot find it, an empty result below would mean nothing.
    const seen = linkedWithQuery(['/office-visits']);
    expect(seen.map((h) => h.where)).toEqual(
      expect.arrayContaining([expect.stringContaining('timelineEvents.ts')]),
    );
  });

  it('CONTROL — and it ignores backend urls that spell the same path', () => {
    // `/agency-scores?year=` and `/kpi?` both appear inside api.get(...) calls.
    const seen = linkedWithQuery(['/agency-scores', '/daily-compliance/kpi']);
    expect(seen).toEqual([]);
  });

  it('/office-visits is no longer one of the query-discarding routes', () => {
    // The fix: it goes through FoldedRoute with carry=['open', ...] instead.
    expect(discarding).not.toContain('/office-visits');
    const app = readFileSync(APP, 'utf8');
    expect(app).toMatch(/path="\/office-visits"[\s\S]{0,400}?carry={\[[^\]]*'open'/);
  });

  it('NO path both discards a query and is linked with one', () => {
    const clashes = linkedWithQuery(discarding).map((h) => `${h.path} linked from ${h.where}`);
    // Listed, not counted: the pair is the finding.
    expect(clashes).toEqual([]);
  });
});
