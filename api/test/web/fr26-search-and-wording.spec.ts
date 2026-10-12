import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * FR26 - Seller Insights search position, and "Photo evidence" wording (2026-10-12).
 *
 * Both gaps were checked against the code before being built:
 *
 *   SEARCH. The seller-name search sat roughly 200 lines down `SellerPerformancePage`, below every
 *   KPI card, and filtered only the comparison table. The seller SELECTOR at the top - the chip row
 *   that is the page's actual navigation - was never filtered at all, so on a long roster you
 *   scrolled sideways to find somebody on a page that already had a search box for exactly that.
 *
 *   WORDING. "Photo Evidence" appeared in a customer tab, a form section, a confirm message, two
 *   tooltips, an aria-label and two Deals messages. The requirement is that a photo attached to an
 *   activity is a Photo REPORT: it is a record of what was done, and calling it evidence claims
 *   something it cannot prove.
 *
 * The tab label is also a URL token (`?tab=Photo%20Evidence`), so the old name is mapped rather
 * than dropped - see LEGACY_TAB. A link already sent still lands on the right tab.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('the seller search is at the top, and narrows both lists', () => {
  const src = WEB('pages', 'SellerPerformancePage.tsx');

  it('the search sits in the page header, above the selector', () => {
    const header = src.indexOf("placeholder=\"Search seller name");
    const selector = src.indexOf('{/* seller selector */}');
    expect(header).toBeGreaterThan(-1);
    expect(selector).toBeGreaterThan(-1);
    expect(header).toBeLessThan(selector);
  });

  it('there is exactly ONE search box, not two', () => {
    // Moving it without removing the original would leave two inputs bound to the same state.
    const hits = src.split('Search seller name').length - 1;
    expect(hits).toBe(2); // the placeholder and its aria-label, on the one field
    expect(src).not.toContain('placeholder="Search seller name..."'); // the old one, verbatim
  });

  it('it narrows the seller selector, which it never used to', () => {
    expect(src).toContain('visibleSellers');
    expect(src).toContain('{visibleSellers.map((s) => {');
  });

  it('it still narrows the comparison table', () => {
    expect(src).toContain('result.filter((r) => r.name.toLowerCase().includes(query))');
  });

  it('the selected seller is never filtered out from under the page', () => {
    // The rest of the page is showing their figures; hiding their chip would leave the page
    // describing somebody who appears nowhere on it.
    expect(src).toContain('s.id === selectedId || s.name.toLowerCase().includes(q)');
  });

  it('the date range stays beside the table it narrows', () => {
    expect(src).toContain('label="Start Date"');
    expect(src).toContain('label="End Date"');
  });

  it('the field is reachable without sight', () => {
    expect(src).toContain("'aria-label': 'Search seller name'");
  });
});

describe('"Photo evidence" is now "Photo report" wherever a person sees it', () => {
  const files: [string, string[]][] = [
    ['the customer tab', ['pages', 'CustomerDetailPage.tsx']],
    ['the customer list', ['pages', 'CustomerManagementPage.tsx']],
    ['the photos tab', ['components', 'LeadPhotosTab.tsx']],
    ['the customer form', ['components', 'CustomerFormDialog.tsx']],
    ['the deal form', ['pages', 'DealsPage.tsx']],
  ];

  it.each(files)('%s uses the new wording', (_what, parts) => {
    expect(WEB(...parts)).toContain('Photo report');
  });

  it.each(files)('%s has no user-visible "Photo Evidence" left', (_what, parts) => {
    const code = stripComments(WEB(...parts));
    // CustomerDetailPage keeps the old string in LEGACY_TAB on purpose - that is a URL key, not
    // a label, and the next test pins it.
    const withoutLegacy = code.replace(/const LEGACY_TAB[^;]+;/, '');
    expect(withoutLegacy).not.toContain('Photo Evidence');
  });

  it('the aria-label was renamed too, not only the tooltip', () => {
    // The first pass missed exactly this on another page. A screen reader would have announced
    // the old name while the screen showed the new one.
    const src = WEB('pages', 'CustomerManagementPage.tsx');
    expect(src).toContain('open Photo report`');
    expect(src).not.toContain('open Photo Evidence');
  });
});

describe('links already sent still work', () => {
  const src = WEB('pages', 'CustomerDetailPage.tsx');

  it('the old tab name in a URL is mapped, not dropped', () => {
    expect(src).toContain("const LEGACY_TAB: Record<string, string> = { 'Photo Evidence': 'Photo report' }");
    expect(src).toContain('const resolvedTab = LEGACY_TAB[askedTab] ?? askedTab;');
  });

  it('an unknown tab still falls back to Home', () => {
    expect(src).toContain("visibleTabs.includes(resolvedTab) ? resolvedTab : 'Home'");
  });

  it('the tab renders under the new name', () => {
    expect(src).toContain("{tab === 'Photo report' && <LeadPhotosTab leadId={c.id} />}");
  });

  it('the list links to the new name', () => {
    expect(WEB('pages', 'CustomerManagementPage.tsx')).toContain("encodeURIComponent('Photo report')");
  });
});
