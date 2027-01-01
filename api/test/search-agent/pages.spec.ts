import { readFileSync } from 'fs';
import { join } from 'path';
import { INFO_TYPES, PAGE_SECTIONS, findPages, pagesFromKnowledge, systemPrompt } from '../../src/search-agent/search-agent.rules';

/**
 * Pages in the search box (owner, 2026-12-30, a phone screenshot: "Agency Report" typed in the search
 * box said "No results."). The box now finds the pages of the person's own menu and the parts of a page
 * people ask for by name; the agent finds the same parts from the server's copy of the list.
 */

const ROOT = join(__dirname, '..', '..', '..');
const web = (p: string) => readFileSync(join(ROOT, 'web', 'src', p), 'utf8');

describe('"Agency Report" finds the Agency Report', () => {
  it('for a manager, first, on the Scores tab where it is', () => {
    expect(findPages('Agency Report', 'manager')[0]).toMatchObject({ title: 'Agency Report', path: '/agencies?section=scores&scoreView=report' });
    expect(findPages('agency report', 'admin')[0].title).toBe('Agency Report');
  });
  it('NEGATIVE - not for a seller, whose Agencies has no Scores tab', () => {
    expect(findPages('Agency Report', 'sales').map((c) => c.path)).not.toContain('/agencies?section=scores&scoreView=report');
  });
  it('NEGATIVE - a page on the administrators\' menu alone is not offered to a manager', () => {
    expect(findPages('Commission', 'manager').map((c) => c.path)).not.toContain('/commissions');
    expect(findPages('Commission', 'admin').map((c) => c.path)).toContain('/commissions');
  });
  it('finds a plural, a part of a page and the words people use', () => {
    expect(findPages('agency', 'manager')[0].path).toBe('/agencies');
    expect(findPages('holding', 'manager')[0].path).toBe('/bookings/holding');
    expect(findPages('visit', 'manager')[0].path).toBe('/visits');
    expect(findPages('', 'manager')).toEqual([]);
  });
});

describe('the reference it reads', () => {
  it('is the assistant\'s, built from the menu: every page once, with what it is for', () => {
    const pages = pagesFromKnowledge();
    expect(pages.length).toBeGreaterThan(100);
    expect(new Set(pages.map((p) => p.path)).size).toBe(pages.length);
    expect(pages.find((p) => p.path === '/agencies')?.about).toMatch(/Agency Report/);
  });
  it('the prompt names the tools and the pages, and is a few thousand characters, not a corpus', () => {
    const s = systemPrompt('2027-01-01');
    expect(s).toContain('agency_figures');
    expect(s).toContain('Agency Report');
    expect(s).toContain('Today is 2027-01-01');
    expect(s.length).toBeLessThan(9000);
  });
});

describe('the browser\'s copies say the same', () => {
  it('the parts of pages: web/src/utils/pageSections.ts', () => {
    const src = web('utils/pageSections.ts');
    for (const s of PAGE_SECTIONS) {
      const line = src.split('\n').find((l) => l.includes(`label: '${s.label}'`));
      expect([s.label, line]).toEqual([s.label, expect.stringContaining(`to: '${s.to}', parent: '${s.parent}'`)]);
      expect([s.label, /managersOnly: true/.test(line ?? '')]).toEqual([s.label, !!s.managersOnly]);
    }
    expect((src.match(/\{ label: '/g) ?? []).length).toBe(PAGE_SECTIONS.length);
  });
  it('the kinds of Add information: web/src/utils/reportTypes.ts', () => {
    const src = web('utils/reportTypes.ts');
    for (const [key, label] of Object.entries(INFO_TYPES)) expect(src).toContain(`{ key: '${key}', label: '${label}'`);
  });
  it('the agency figures are the agency page\'s own labels', () => {
    const page = web('pages/AgencyDetailPage.tsx');
    for (const label of ['Units sold', 'Sales value', 'Last sale', 'Open deals', 'Customers brought', 'They visited us', 'We visited them', 'Calls / texts we made']) {
      expect(page).toContain(`label: '${label}'`);
    }
  });
  it('the week\'s figures are Home\'s own labels', () => {
    const src = web('utils/weekFigures.ts');
    for (const label of ['General Note', 'Activity', 'New Customer', 'Deal', 'Task']) expect(src).toContain(`label: '${label}'`);
  });
});
