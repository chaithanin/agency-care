import * as fs from 'fs';
import * as path from 'path';

/**
 * One destination, one entry — within a menu.
 *
 * There are three menus, one per kind of account (`managerGroups`, `salesNav`, `staffNav`), and the
 * same page appearing in two of them is normal: each role gets its own list. The same page twice in
 * ONE of them is not.
 *
 * Employee Chat managed both mistakes at once. It was listed twice in the manager menu — under
 * Overview and again under Requests & Documents — which nobody saw because the second section is
 * collapsed by default, and that is how it survived a release. And it was in no other menu at all,
 * so the sales and office staff the feature was built for could reach it only by typing the URL.
 *
 * The owner chose to keep the Overview entry (2026-10-20); it is also in the other two menus now.
 */
const LAYOUT = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'web', 'src', 'components', 'Layout.tsx'), 'utf8');

const MENUS = ['managerGroups', 'salesNav', 'staffNav'] as const;

/**
 * Entries that were already listed twice in the manager menu before this test existed, left alone
 * on purpose: each is a page that genuinely belongs under two headings, and deciding which one to
 * drop is the owner's call, not a tidy-up to do quietly. They are written down so that a NEW
 * duplicate still fails, and so the list is visible rather than forgotten.
 */
const KNOWN_DOUBLE: Record<string, string[]> = {
  managerGroups: ['/payments', '/commissions', '/agency-matrix', '/visits'],
};

/** The `to:` of every entry inside one menu definition, in order. */
function destinations(menu: string): string[] {
  const start = LAYOUT.indexOf(`const ${menu} = [`);
  if (start < 0) return [];
  // each menu ends where the next `const <name> =` begins
  const after = LAYOUT.slice(start + 10);
  const end = after.search(/\n  (?:const|\/\/ flat list)/);
  const block = end === -1 ? after : after.slice(0, end);
  return [...block.matchAll(/\{\s*to:\s*'([^']+)'\s*,\s*label:/g)].map((m) => m[1]);
}

describe('each menu lists a destination once', () => {
  it('finds all three menus — the test is worthless if the shape changed', () => {
    for (const menu of MENUS) expect(destinations(menu).length).toBeGreaterThan(5);
  });

  for (const menu of MENUS) {
    it(`${menu} has no new destination twice`, () => {
      const allowed = KNOWN_DOUBLE[menu] ?? [];
      const seen = new Map<string, number>();
      for (const to of destinations(menu)) seen.set(to, (seen.get(to) ?? 0) + 1);
      const twice = [...seen.entries()]
        .filter(([to, n]) => n > 1 && !allowed.includes(to))
        .map(([to, n]) => `${to} x${n}`);
      expect(twice).toEqual([]);
    });
  }
});

describe('the list of known duplicates stays honest', () => {
  it('every entry on it is still actually duplicated', () => {
    // when the owner decides which heading one of these belongs under, this fails and the line
    // comes off the list, rather than the allowance quietly covering something else later
    for (const [menu, allowed] of Object.entries(KNOWN_DOUBLE)) {
      const list = destinations(menu);
      for (const to of allowed) {
        expect(list.filter((x) => x === to).length).toBeGreaterThan(1);
      }
    }
  });
});

describe('Employee Chat', () => {
  it('is in every menu — internal chat is for every employee, not only managers', () => {
    for (const menu of MENUS) expect(destinations(menu)).toContain('/chat');
  });

  it('sits beside Home, which is where the owner asked for it', () => {
    // it carries the unread badge, so where it sits is where people will look for the count
    for (const menu of MENUS) {
      const list = destinations(menu);
      expect(list.indexOf('/chat')).toBe(list.indexOf('/home') + 1);
    }
  });
});
