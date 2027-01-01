import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Nine menu entries hidden on the owner's instruction (2026-11-17): Sold Deals, Holding Unit
 * Information, Booking, Payments, Commission, Deposit Tracking, Sale Assessment, Complaint
 * Management and Assessment Dashboard.
 *
 * ── What "hidden" means here, and what it does not ──
 *
 * The word used was "for now", so the entries are MARKED rather than deleted, behind one constant
 * that turns them all back on. The routes still answer, exactly as they do for the three entries
 * taken out of this menu before — a bookmark or a link already sent still opens the page. That is
 * the house precedent, written into Layout.tsx, and it is asserted below so nobody later reads the
 * hiding as a permission.
 *
 * ── The part that would have shipped half-working ──
 *
 * Three of the nine appear in TWO menus: the grouped office menu and the flat Sales menu, under
 * different labels (`Holding Unit Information` vs `Holding Units`). And the flat menu rendered its
 * items straight, applying neither `adminOnly` nor `hidden` — so a `hidden` entry there would
 * simply have stayed on screen. Both halves are pinned.
 *
 * ── 2026-11-20: three came back ──
 *
 * The owner asked for Booking, Holding and Sold Deals to come back as ONE menu entry named
 * Booking (a page with three tabs). Those three are now pinned in booking-one-menu.spec.ts;
 * the six below are still hidden.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const LAYOUT = WEB('components', 'Layout.tsx');
const APP = WEB('App.tsx');

/** label → the route it points at. */
const HIDDEN: [string, string][] = [
  ['Payments', '/payments'],
  ['Commission', '/commissions'],
  ['Deposit Tracking', '/deposits'],
  ['Sale Assessment', '/sale-assessments'],
  ['Complaint Management', '/help-requests?category=complaint'],
  ['Assessment Dashboard', '/assessment-dashboard'],
];

/** Every menu entry line, as written. */
const entryLines = LAYOUT.split('\n').filter((l) => /\{\s*to:\s*'/.test(l));

/**
 * The same lines MINUS the Reports group.
 *
 * Two of the nine labels are not unique: the Reports group has its own `Payment` and `Commission`
 * entries pointing at the same two pages, and they are deliberately left visible because they were
 * not on the owner's list. Written out rather than left as a quiet exception — this test failed on
 * exactly that the first time it ran, and the honest reading is that "hide Commission" has two
 * possible meanings and only one of them was asked for.
 */
const REPORTS = LAYOUT.slice(LAYOUT.indexOf("key: 'reports'"), LAYOUT.indexOf("key: 'master'"));
const hideableLines = entryLines.filter((l) => !REPORTS.includes(l));

describe('the six still hidden are marked, and the count is stated', () => {
  it('six lines carry the flag — none of the six is in the Sales menu', () => {
    // Counted, not merely "found": a regex that matched one line would satisfy every per-label
    // assertion below on its own if they were written loosely.
    const marked = entryLines.filter((l) => l.includes('hidden: HIDDEN_FOR_NOW'));
    expect(marked).toHaveLength(6);
  });

  it.each(HIDDEN)('%s (%s) is hidden everywhere the owner asked', (label, to) => {
    const lines = hideableLines.filter((l) => l.includes(`to: '${to}'`));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l).toContain('hidden: HIDDEN_FOR_NOW');
    // The label too, so a route that moved to a differently-named entry cannot satisfy this by
    // pointing at the same page.
    expect(lines.some((l) => l.includes(`label: '${label}'`))).toBe(true);
  });

  it('Booking is back and carries no flag (owner, 2026-11-20) — in the sales menu again since 2026-12-15 (#15)', () => {
    const lines = hideableLines.filter((l) => l.includes("to: '/bookings'"));
    // the management menu and the sales menu, each hidden only from those the page does not let in
    expect(lines).toHaveLength(2);
    for (const l of lines) expect(l).not.toContain('HIDDEN_FOR_NOW');
    for (const l of lines) expect(l).toContain('hidden: !seesBookings(user)');
  });
});

describe('what was deliberately left alone', () => {
  it('the Reports group keeps its own Payment and Commission entries', () => {
    // Not on the owner's list. They point at the same two pages, which is worth knowing and was
    // reported — but widening the instruction is not this change's business.
    const reports = LAYOUT.slice(LAYOUT.indexOf("key: 'reports'"), LAYOUT.indexOf("key: 'master'"));
    expect(reports).toContain("{ to: '/payments', label: 'Payment'");
    expect(reports).not.toContain('HIDDEN_FOR_NOW');
  });

  it('entries that were not on the list are untouched', () => {
    // Control for the per-label loop: if `hidden` had been applied to the whole group, these
    // would be marked too and every assertion above would still pass.
    for (const to of ['/deals', '/customers', '/agencies', '/appointments']) {
      const lines = hideableLines.filter((l) => l.includes(`to: '${to}'`));
      expect(lines.length).toBeGreaterThan(0);
      for (const l of lines) expect(l).not.toContain('HIDDEN_FOR_NOW');
    }
  });
});

describe('hidden is not forbidden', () => {
  it.each(HIDDEN)('the route for %s still exists in App.tsx', (_label, to) => {
    const path = to.split('?')[0];
    expect(APP).toContain(`path="${path}"`);
  });

  it('the file says so, so the next reader does not mistake a hidden menu for a locked door', () => {
    expect(LAYOUT).toContain('the ROUTES still answer');
  });
});

describe('the flat Sales menu actually applies the flag', () => {
  it('renders the filtered list, not the raw one', () => {
    // The gap this change had to close first: `navItems.map(...)` applied neither `adminOnly` nor
    // `hidden`, so three of the nine would have stayed on screen for exactly the people whose menu
    // they are in.
    // (2026-11-27) the Marketing pages are taken out here and rendered under their own heading
    // below - from the same list, so they are still the filtered entries.
    expect(LAYOUT).toContain(': visibleNavItems.filter((n) => !marketingSection.some((m) => m.to === n.to)).map((n) => renderNavItem(n))}');
    expect(LAYOUT).not.toContain(': navItems.map((n) => renderNavItem(n))}');
  });

  it('and the menu search uses the same filtered list', () => {
    // A hidden entry that the search box still finds is not hidden.
    expect(LAYOUT).toContain('searchFlatMenu(visibleNavItems, menuQuery)');
  });

  it('the filter applies both rules', () => {
    expect(LAYOUT).toContain('const visibleNavItems = navItems.filter((it) => (!it.adminOnly || isAdmin) && !it.hidden);');
  });

  it('the unfiltered list is still what names the current page', () => {
    // `navItems` also looks up the page label for the PDF export header. Filtering it would make a
    // hidden page export as "Report" instead of its name.
    expect(LAYOUT).toContain("const label = navItems.find((n) => n.to === loc.pathname)?.label ?? 'Report';");
  });
});

describe('turning them back on', () => {
  it('is one line', () => {
    expect(LAYOUT).toContain('const HIDDEN_FOR_NOW = true;');
    // Control: the constant is actually wired to the entries rather than declared and ignored.
    expect(LAYOUT.split('HIDDEN_FOR_NOW').length - 1).toBeGreaterThan(6);
  });
});
