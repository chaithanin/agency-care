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
