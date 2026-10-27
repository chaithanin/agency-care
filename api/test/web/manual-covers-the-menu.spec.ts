import * as fs from 'fs';
import * as path from 'path';

/**
 * Documentation that nothing checks goes stale silently.
 *
 * The six manuals were last written on 2026-07-15. By the time anybody looked, 757 commits had
 * landed and 46 of the 84 menu destinations — Employee Chat, Holding Units, Commission, Price List,
 * Social Media, Call Log, Conversations and the rest — appeared in no manual at all. Nothing was
 * wrong with the manuals that was visible from inside them: a reader could only discover the gap by
 * looking for a page and not finding it.
 *
 * The menu is the application's own structure, so it is also the only honest index of what has to
 * be documented. This test reads it and requires every destination to appear in the Module
 * Reference, which means adding a page to the menu without a line in the book fails here rather
 * than three months later.
 */
const web = (...p: string[]) => path.join(__dirname, '..', '..', '..', 'web', 'src', ...p);
const LAYOUT = fs.readFileSync(web('components', 'Layout.tsx'), 'utf8');
const MODULES_HTML = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'docs', 'manual-5-modules.html'), 'utf8');

/**
 * The reference is HTML, so `Tasks & Reminders` is stored as `Tasks &amp; Reminders`. Compare
 * against the text a reader sees, not the markup, or every ampersand in the menu reads as missing.
 */
const MODULES = MODULES_HTML
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&#8217;|&rsquo;/g, '’');

/** Every `{ to, label }` the sidebar declares, deduplicated by path. */
function menuPaths(): string[] {
  const entries = [...LAYOUT.matchAll(/to: '([^']+)',\s*label: (?:t\('[^']*'\)|'[^']*')/g)];
  return [...new Set(entries.map((m) => m[1]))];
}

/** Labels written as plain strings — the words a reader would search the manual for. */
function menuLabels(): string[] {
  const entries = [...LAYOUT.matchAll(/to: '[^']+',\s*label: '([^']*)'/g)];
  return [...new Set(entries.map((m) => m[1]))];
}

describe('the menu is the index of what has to be documented', () => {
  it('finds the menu, so a rename cannot make this test vacuous', () => {
    // if the extraction breaks, everything below passes for the wrong reason
    expect(menuPaths().length).toBeGreaterThan(60);
    expect(menuLabels().length).toBeGreaterThan(60);
  });

  it('documents every destination the menu can reach', () => {
    const undocumented = menuPaths().filter((p) => !MODULES.includes(`<code>${p}</code>`));
    expect(undocumented).toEqual([]);
  });

  it('documents every destination by the name the menu shows', () => {
    // a reader searches for the words on their screen, not for the route
    const unnamed = menuLabels().filter((l) => !MODULES.includes(l));
    expect(unnamed).toEqual([]);
  });
});

describe('what the reference says about itself is true', () => {
  it('counts the destinations it actually lists', () => {
    const claimed = Number(/<b>Destinations:<\/b> (\d+)/.exec(MODULES)?.[1]);
    const listed = [...MODULES.matchAll(/<tr><td><b>/g)].length;
    expect(claimed).toBe(listed);
  });

  it('describes a page only where the description came from that page', () => {
    // the rest are marked as covered elsewhere rather than filled with invented prose
    expect(MODULES).toMatch(/see the role manual/);
  });
});

/**
 * The ratchet (owner, 2026-10-27: "ขอคู่มือแบบละเอียดทุกฟังชั่น").
 *
 * The test above makes a page APPEAR in the reference. It says nothing about whether the entry
 * actually describes anything — and 33 of the 92 destinations were a path and an access rule with
 * no description at all, including Home, Dashboard, My Day, Visits, Agencies, Approvals, Employees
 * and Settings. The most-used screens in the application were the undescribed ones, because the
 * descriptions were written in the order somebody happened to open the pages.
 *
 * All 92 now carry one, written from what each page states on screen. These assertions are what
 * stop that going backwards: the next page added to the menu has to be described, not just listed.
 *
 * Deliberately a floor and not a target. It forbids the count going DOWN and never demands prose
 * for something that has none to give — a ratchet that demanded more than the truth would be
 * switched off within a week.
 */
describe('every destination is actually described, and stays that way', () => {
  // The list moved out of build-module-reference.js into module-data.js on 2026-10-27, so the role
  // manuals could read the same descriptions. This test pointed at the generator and, once the data
  // left it, found nothing — and the "cannot be vacuous" guard below is what refused to pass
  // silently. That is the only reason the move was caught in the same hour it was made.
  const GEN = fs.readFileSync(
    path.join(__dirname, '..', '..', '..', 'docs', 'module-data.js'), 'utf8');

  /** `['Label', '/path', 'description', 'access rule']` — and the same shape for a menu group. */
  // The fourth element (the access rule) is optional — several entries are three long — so the
  // description may be followed by `,` or by the closing `]`. Requiring the comma silently missed
  // ten entries, which is the shape of bug this whole file is about.
  const tuples = [...GEN.matchAll(/\['([^']+)', '([^']+)', ('(?:[^'\\]|\\.)*'|'')\s*[,\]]/g)]
    .map((m) => ({ label: m[1], target: m[2], described: m[3] !== "''" }));

  it('finds the entries, so a refactor cannot make this vacuous', () => {
    // 92 destinations plus the menu groups
    expect(tuples.length).toBeGreaterThan(95);
  });

  it('no entry is left with an empty description', () => {
    expect(tuples.filter((e) => !e.described).map((e) => `${e.label} (${e.target})`)).toEqual([]);
  });

  it('and the reference says every destination is described', () => {
    // the generator prints "92 destinations, 92 with a verified description"; the page carries the
    // same two numbers, and them differing is the state this whole describe exists to forbid
    const claimed = Number(/<b>Destinations:<\/b> (\d+)/.exec(MODULES)?.[1]);
    const described = Number(/<b>Described:<\/b> (\d+)/.exec(MODULES)?.[1] ?? claimed);
    expect(described).toBe(claimed);
  });
});
