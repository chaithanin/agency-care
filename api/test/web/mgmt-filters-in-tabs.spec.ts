import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Owner, 2026-12-29, a phone screenshot of the Management Dashboard's Communication tab with a box
 * drawn at the start of the tab bar: "show here in the menu that you can choose the search dates or
 * choose filter search, so it is easy to look at the information every time; you can search as you
 * want and see data according to the filter or dates we choose."
 */
const web = (p: string) => readFileSync(join(__dirname, '../../../web/src', p), 'utf8');

describe('the Management Dashboard has its dates and filters in the tab bar', () => {
  const page = web('pages/ManagementDashboardPage.tsx');
  const panel = web('components/intelligence/IntelFilterPanel.tsx');

  it('a button at the start of the sticky tab bar, before the tabs', () => {
    // on a computer; on a phone they are in the page bar (phone-page-bar.spec.ts)
    const sticky = page.indexOf("position: 'sticky'");
    const bar = page.slice(sticky, page.indexOf('</Tabs>', sticky));
    expect(bar).toContain('<FiltersInTabs');
    expect(bar.indexOf('<FiltersInTabs')).toBeLessThan(bar.indexOf('<Tabs'));
  });

  it('the button says the dates on screen and how many filters are on', () => {
    const fn = page.slice(page.indexOf('function FiltersInTabs'));
    expect(fn).toMatch(/badgeContent=\{count\}/);
    expect(fn).toContain("{days || 'Dates and filters'}");
    expect(fn).toMatch(/aria-label=\{`Dates and filters: \$\{days\}/);
  });

  it('it opens the very same filters as the panel, with the page state, so the figures follow them', () => {
    const fn = page.slice(page.indexOf('function FiltersInTabs'));
    expect(fn).toContain('<IntelFilterPanel inSheet filters={filters} set={set} clear={clear} defaultRange={defaultRange} choices={choices}');
    expect(page).toContain('<FiltersInTabs filters={filters} set={set} clear={clear} defaultRange={defaultRange} choices={data?.choices ?? null}');
  });

  it('in the sheet every picker shows in place (no second sheet inside the first)', () => {
    expect(panel).toContain('inSheet ? pickers : <ResponsiveFilters');
  });

  it('a sheet from the bottom on a phone, from the side on a wider screen, with Show results and Clear all', () => {
    const fn = page.slice(page.indexOf('function FiltersInTabs'));
    expect(fn).toContain("anchor={phone ? 'bottom' : 'right'}");
    expect(fn).toContain('Show results');
    expect(fn).toContain('Clear all');
  });

  it('the panel above the page is still there, and the Agency Report charts still use it as before', () => {
    // on a computer; on a phone the bar has it all (search, dates and filters), so it is not there twice
    expect(page).toContain('{!hasBar && <IntelFilterPanel filters={filters} set={set} clear={clear} defaultRange={defaultRange} choices={data?.choices ?? null} />}');
    expect(web('components/agency/AgencyActivityCharts.tsx')).not.toContain('inSheet');
  });
});
