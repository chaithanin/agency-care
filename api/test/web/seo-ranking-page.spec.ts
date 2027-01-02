import { readFileSync } from 'fs';
import { join } from 'path';
import {
  FILTERS, PDF_ROWS_PER_PAGE, filterCounts, moveText, pathOf, pdfPages, spanText, visibleKeywords,
  type KeywordResult, type SheetBlock, type UrlRow,
} from '../../../web/src/pages/marketing/seo/seoRanking';
import { compareKeyword, toSheet, windowsEnding } from '../../src/seo-ranking/seo-ranking.rules';

/**
 * The SEO ranking page (owner, 2026-12-31): Marketing > SEO Ranking, for marketing staff and managers,
 * with a week picker, a search box, filters (moved up / down / disappeared / page 1), each URL opening
 * in a new tab, and the PDF in the template's layout.
 */
const web = (p: string) => readFileSync(join(__dirname, '../../../web/src', p), 'utf8');
const page = web('pages/marketing/seo/SeoRankingPage.tsx');
const print = web('pages/marketing/seo/SeoPrintSheet.tsx');

const row = (o: Partial<UrlRow>): UrlRow => ({ url: null, initial: null, current: null, diff: null, impressions: 0, clicks: 0, ctr: 0, move: 'none', page: 'Unchanged', ...o });
const list: KeywordResult[] = [
  { number: 1, keyword: 'condo pattaya', rows: [
    row({ url: 'https://globaltopgroup.com/properties/city-garden-tower/', initial: 14, current: 2.9, diff: -11.1, move: 'up', page: 'On 1st Page' }),
    row({ url: 'https://globaltopgroup.com/properties/city-garden-pattaya/', initial: 22, current: 28, diff: 6, move: 'down', page: 'On 3rd Page' }),
    row({ url: 'https://globaltopgroup.com/properties/the-cloud/', initial: 14, move: 'gone', page: 'Disappeared' }),
  ] },
  { number: 2, keyword: 'pattaya travel', rows: [row({})] },
  { number: 3, keyword: 'คอนโดพัทยา', rows: [row({ url: 'https://globaltopgroup.com/th/คอนโด/', current: 44, move: 'new', page: 'On 5th Page' })] },
];

describe('where the page is and who sees it', () => {
  it('is a route of its own under Marketing, wrapped for the Content Planner\'s people', () => {
    const app = web('App.tsx');
    expect(app).toContain("const SeoRankingPage = lazy(() => import('./pages/marketing/seo/SeoRankingPage'));");
    expect(app).toContain('<Route path="/marketing/seo-ranking" element={<SeoRankingOnly><SeoRankingPage /></SeoRankingOnly>} />');
    const only = web('pages/marketing/seo/SeoRankingOnly.tsx');
    expect(only).toContain('can(user, CONTENT_PLANNER_ROLES)');
    expect(only).toContain("api.get('/seo-ranking/meta')"); // a Marketing-department member is let in by the server
    expect(only).toContain("e?.response?.status === 403 ? 'no' : 'yes'");
  });

  it('is in the Marketing menu beside the Content Planner, for the same people', () => {
    const layout = web('components/Layout.tsx');
    expect(layout).toContain("...(seesPlanner ? [{ to: '/marketing/seo-ranking', label: 'SEO Ranking', icon: <TravelExploreRoundedIcon");
    const planner = layout.indexOf("to: '/marketing/content'");
    expect(planner).toBeGreaterThan(-1);
    expect(layout.indexOf("to: '/marketing/seo-ranking'")).toBeGreaterThan(planner);
  });

  it('leaves the Content Planner\'s own files alone (another session builds Marketing Reports)', () => {
    expect(page).not.toMatch(/from '\.\.\/ContentPlannerPage'|from '\.\.\/contentPlanner'/);
  });
});

describe('the week picker, search and filters', () => {
  it('keeps the week, the search and the filter as page state, so Back returns to them', () => {
    expect(page).toContain("usePageState('seo.week', '', { url: 'week' })");
    expect(page).toContain("usePageState('seo.q', '', { url: 'q' })");
    expect(page).toContain("usePageState<string>('seo.filter', 'all')");
    expect(page).toContain('label="Week"');
  });

  it('offers moved up, moved down, disappeared and page 1 (and new, not in Google)', () => {
    expect(FILTERS.map((f) => f.key)).toEqual(['all', 'up', 'down', 'gone', 'page1', 'new', 'none']);
    expect(FILTERS.map((f) => f.label)).toEqual(['All keywords', 'Moved up', 'Moved down', 'Disappeared', 'On page 1', 'New', 'Not in Google']);
  });

  it('a filter shows the keywords with such a URL, and only those URLs', () => {
    expect(visibleKeywords(list, 'down', '').map((k) => [k.keyword, k.rows.map((r) => r.move)])).toEqual([['condo pattaya', ['down']]]);
    expect(visibleKeywords(list, 'gone', '').map((k) => k.rows[0].page)).toEqual(['Disappeared']);
    expect(visibleKeywords(list, 'page1', '').map((k) => k.keyword)).toEqual(['condo pattaya']);
    expect(visibleKeywords(list, 'none', '').map((k) => k.keyword)).toEqual(['pattaya travel']);
    expect(visibleKeywords(list, 'all', '')).toHaveLength(3);
    expect(filterCounts(list)).toEqual({ all: 3, up: 1, down: 1, gone: 1, page1: 1, new: 1, none: 1 });
  });

  it('the search finds a keyword, in Thai too, or a URL', () => {
    expect(visibleKeywords(list, 'all', '  CONDO ').map((k) => k.keyword)).toEqual(['condo pattaya']);
    expect(visibleKeywords(list, 'all', 'พัทยา').map((k) => k.keyword)).toEqual(['คอนโดพัทยา']);
    expect(visibleKeywords(list, 'all', 'the-cloud').map((k) => [k.keyword, k.rows.length])).toEqual([['condo pattaya', 1]]);
    expect(visibleKeywords(list, 'all', 'th/คอนโด').map((k) => k.keyword)).toEqual(['คอนโดพัทยา']); // a URL's Thai path, as read
    expect(visibleKeywords(list, 'down', 'travel')).toEqual([]);
  });

  it('says the movement in words on a phone, and the weeks as dates', () => {
    expect(list[0].rows.map(moveText)).toEqual(['Up 11.1', 'Down 6', 'Gone']);
    expect(moveText(list[2].rows[0])).toBe('New');
    expect(spanText('2026-12-21', '2026-12-27')).toBe('21–27 Dec 2026');
    expect(spanText('2026-11-30', '2026-12-06')).toBe('30 Nov – 6 Dec 2026');
    expect(spanText('2026-12-28', '2027-01-03')).toBe('28 Dec 2026 – 3 Jan 2027');
  });
});

describe('what each row shows', () => {
  it('each URL opens in a new tab: the phone line by the shared link, the table by its path', () => {
    expect(page).toContain('<WebPageLink url={r.url} />');
    expect(web('components/WebPageLink.tsx')).toContain('target="_blank" rel="noopener noreferrer"');
    expect(page).toContain('<PathLink url={r.url} />');
    expect(page).toContain('<Link href={url} target="_blank" rel="noopener noreferrer"');
    expect(pathOf('https://globaltopgroup.com/properties/the-cloud/')).toBe('/properties/the-cloud/');
    expect(pathOf('https://globaltopgroup.com')).toBe('/');
    expect(pathOf('https://globaltopgroup.com/th/%E0%B8%84%E0%B8%AD%E0%B8%99%E0%B9%82%E0%B8%94/')).toBe('/th/คอนโด/');
    expect(pathOf('not a url')).toBe('not a url');
  });

  it('no data reads "Not in Google", never #VALUE! or N/A', () => {
    expect(page).toContain('absent={NOT_IN_GOOGLE}');
    expect(page).toContain("absent={r.move === 'none' ? NOT_IN_GOOGLE : NOT_IN_GOOGLE_THIS_WEEK}");
    expect(page).toContain('Not in Google this week or last');
    expect(page + print).not.toMatch(/#VALUE!|'N\/A'|"N\/A"/);
  });

  it('says plainly when Search Console is not connected yet, and when the figures are made up', () => {
    expect(page).toContain('Not connected to Search Console yet');
    expect(page).toContain('Sample figures: not from Google');
    // not connected: no report yet, and the SEO team's own sheet can be imported meanwhile (owner, 2027-01-02)
    expect(page).toContain("title={meta.connection.connected ? 'No week fetched yet' : 'No report yet: Search Console is not connected'}");
  });

  it('only managers get "Fetch again" (the server decides; the page follows)', () => {
    expect(page).toContain('{meta?.canRun && (');
  });
});

describe('the PDF: the template\'s layout', () => {
  it('draws the server\'s sheet: its two header rows on every page, Number and Keyword spanning a keyword\'s rows', () => {
    expect(print).toContain('{sheet.groups.map((g, i) => <th key={i} colSpan={g.span}');
    expect(print).toContain('{sheet.columns.map((c) => <th key={c.key}');
    expect(print).toContain('<td rowSpan={b.rows.length} style={td}>{b.number}</td>');
    expect(print).toContain('{b.keyword}</td>}');
    expect(print).toContain('data-seo-page');
    expect(page).toContain('setPrint(await seoApi.sheet(shownWeek.weekTo))');
    expect(web('pages/marketing/seo/seoPdf.ts')).toContain("new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })");
  });

  it('the sheet it draws has the template\'s columns', () => {
    const sheet = toSheet([compareKeyword(1, 'condo pattaya', [], [])], windowsEnding('2026-12-27'));
    expect(sheet.columns.map((c) => c.key)).toEqual(['number', 'keyword', 'initial', 'current', 'diff', 'impressions', 'clicks', 'ctr', 'page', 'url', 'note']);
  });

  it('keeps a keyword\'s rows on one page, and splits only a keyword too long for any page', () => {
    const b = (number: number, n: number): SheetBlock => ({ number, keyword: `k${number}`, rows: Array.from({ length: n }, () => []) });
    expect(PDF_ROWS_PER_PAGE).toBe(22);
    const pages = pdfPages([b(1, 10), b(2, 10), b(3, 5), b(4, 1)]);
    expect(pages.map((p) => p.map((x) => x.number))).toEqual([[1, 2], [3, 4]]);
    const long = pdfPages([b(1, 3), b(2, 30), b(3, 2)]);
    expect(long.map((p) => p.map((x) => `${x.number}:${x.rows.length}`))).toEqual([['1:3'], ['2:22'], ['2:8'], ['3:2']]);
    // 72 one-row keywords: four pages, none over the limit, nothing lost
    const many = pdfPages(Array.from({ length: 72 }, (_, i) => b(i + 1, 1)));
    expect(many).toHaveLength(4);
    expect(many.flat().length).toBe(72);
    expect(pdfPages([])).toEqual([]);
  });
});
