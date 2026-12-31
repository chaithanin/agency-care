import ExcelJS from 'exceljs';
import { ForbiddenException } from '@nestjs/common';
import { ROLES_KEY } from '../../src/auth/guards';
import { isMarketingPath } from '../../src/common/marketing-preview';
import { CONTENT_ROLES } from '../../src/marketing-content/marketing-content.rules';
import {
  GoogleSearchConsoleClient, NotConnectedError, pickProperty, reasonOf,
  type Connection, type SearchConsoleClient,
} from '../../src/seo-ranking/search-console.client';
import { SampleSearchConsoleClient, isSampleSource } from '../../src/seo-ranking/search-console.sample';
import { SeoRankingController } from '../../src/seo-ranking/seo-ranking.controller';
import { KEYWORDS_FROM_FILE, type GscRow } from '../../src/seo-ranking/seo-ranking.rules';
import { RUN_ROLES, SeoRankingService } from '../../src/seo-ranking/seo-ranking.service';
import { MemorySeoRankingStore } from '../../src/seo-ranking/seo-ranking.memory-store';

/**
 * The SEO report's service against an in-memory store and a stand-in Search Console: nothing here
 * reaches Google or a database. Owner, 2026-12-31: weekly, in the system, PDF + Excel, the 72 keywords.
 */
const THU_31_DEC = Date.parse('2026-12-31T03:00:00Z'); // 10:00 Bangkok
const marketing = { id: 'u-mk', role: 'marketing', activeRole: 'marketing' };
const manager = { id: 'u-mg', role: 'manager', activeRole: 'manager' };

class FakeGsc implements SearchConsoleClient {
  calls: { keyword: string; from: string; to: string }[] = [];
  connection: Connection = { ok: true, siteUrl: 'sc-domain:globaltopgroup.com' };
  dayIn = true;
  data: Record<string, GscRow[]> = {};
  failOnce = new Set<string>();
  async connect() { return this.connection; }
  async hasDay() { return this.dayIn; }
  async query(_s: string, keyword: string, from: string, to: string) {
    this.calls.push({ keyword, from, to });
    const key = `${keyword}|${from}`;
    if (this.failOnce.delete(key)) throw new NotConnectedError('failed', 'socket hang up');
    return this.data[key] ?? [];
  }
}

function make(keywords: readonly string[] = ['condo pattaya', 'pattaya travel'], gsc: SearchConsoleClient = new FakeGsc(), now = THU_31_DEC) {
  const store = new MemorySeoRankingStore(keywords);
  const svc = new SeoRankingService(store, gsc);
  svc.now = () => now;
  return { store, svc, gsc: gsc as FakeGsc };
}

describe('a week from Search Console', () => {
  it('asks for every keyword over both weeks, with query + page, and stores the comparison', async () => {
    const { svc, gsc, store } = make();
    gsc.data['condo pattaya|2026-12-14'] = [{ page: 'https://globaltopgroup.com/a/', position: 14, impressions: 10, clicks: 0 }];
    gsc.data['condo pattaya|2026-12-21'] = [{ page: 'https://globaltopgroup.com/a/', position: 2.9, impressions: 10, clicks: 1 }];
    const out = await svc.daily();
    expect(out).toMatchObject({ status: 'ready', weekTo: '2026-12-27' });
    expect(gsc.calls.map((c) => `${c.keyword} ${c.from}..${c.to}`).sort()).toEqual([
      'condo pattaya 2026-12-14..2026-12-20', 'condo pattaya 2026-12-21..2026-12-27',
      'pattaya travel 2026-12-14..2026-12-20', 'pattaya travel 2026-12-21..2026-12-27',
    ]);
    const w = await svc.week('2026-12-27');
    expect(w.week).toMatchObject({ weekFrom: '2026-12-21', weekTo: '2026-12-27', prevFrom: '2026-12-14', prevTo: '2026-12-20', status: 'ready', byHand: false });
    expect(w.keywords[0].rows[0]).toMatchObject({ initial: 14, current: 2.9, diff: -11.1, move: 'up', ctr: 10 });
    expect(w.keywords[1]).toMatchObject({ number: 2, keyword: 'pattaya travel', rows: [expect.objectContaining({ move: 'none' })] });
    expect(w.summary).toMatchObject({ keywords: 2, onPage1: 1, up: 1, notInGoogle: 1 });
    expect(store.wks).toHaveLength(1);
  });

  it('does not ask Google again once the week is in', async () => {
    const { svc, gsc } = make();
    await svc.daily();
    const n = gsc.calls.length;
    expect(await svc.daily()).toEqual({ status: 'already', weekTo: '2026-12-27' });
    expect(gsc.calls).toHaveLength(n);
  });

  it('waits for Google\'s figures for the last day, and stores nothing meanwhile', async () => {
    const { svc, gsc, store } = make();
    gsc.dayIn = false;
    expect(await svc.daily()).toEqual({ status: 'waiting', weekTo: '2026-12-27' });
    expect(store.wks).toHaveLength(0);
    expect(gsc.calls).toHaveLength(0);
  });

  it('a week later it reports anyway (a site with no searches on that one day)', async () => {
    const { svc, gsc } = make(undefined, undefined, Date.parse('2027-01-03T03:00:00Z'));
    gsc.dayIn = false;
    svc.now = () => Date.parse('2027-01-03T03:00:00Z'); // Sun 3 Jan: the due week is still 21-27 Dec, 7 days after its last day
    expect((await svc.daily()).status).toBe('waiting');
    svc.now = () => Date.parse('2027-01-04T03:00:00Z');
    // Mon 4 Jan: still 21-27 Dec due, now 8 days after its last day
    expect(await svc.daily()).toMatchObject({ status: 'ready', weekTo: '2026-12-27' });
  });

  it('retries a search that fails once; a keyword that keeps failing fails the week, never half a report', async () => {
    const { svc, gsc } = make();
    gsc.failOnce.add('condo pattaya|2026-12-21');
    expect((await svc.daily()).status).toBe('ready');
    const b = make();
    b.gsc.query = async () => { throw new NotConnectedError('failed', 'socket hang up'); };
    const out = await b.svc.daily();
    expect(out).toMatchObject({ status: 'failed', weekTo: '2026-12-27' });
    expect(b.store.wks[0]).toMatchObject({ status: 'failed', rows: [] });
    await expect(b.svc.week('2026-12-27')).rejects.toThrow('There is no report for this week yet');
  });

  it('a failed run again never replaces a week that is in', async () => {
    const { svc, gsc, store } = make();
    await svc.daily();
    gsc.connection = { ok: false, reason: 'no_access', detail: 'gone' };
    const out = await svc.runByHand(manager);
    expect(out.status).toBe('failed');
    expect(store.wks[0].status).toBe('ready');
  });
});

describe('not connected to Search Console yet', () => {
  it('the page is told why, in words, and the run is stored as failed with the reason', async () => {
    const gsc = new FakeGsc();
    gsc.connection = { ok: false, reason: 'no_access', detail: 'No Search Console property for globaltopgroup.com is shared with the app\'s account' };
    const { svc, store } = make(undefined, gsc);
    const meta = await svc.meta(marketing);
    expect(meta.connection).toEqual({
      connected: false, sample: false, reason: 'no_access',
      text: "The app's Google account has not been added to the globaltopgroup.com property in Search Console.",
      detail: expect.stringContaining('No Search Console property'),
    });
    expect(meta.weeks).toEqual([]);
    expect(meta.due).toEqual({ weekFrom: '2026-12-21', weekTo: '2026-12-27', prevFrom: '2026-12-14', prevTo: '2026-12-20' });
    const out = await svc.daily();
    expect(out).toMatchObject({ status: 'failed', error: expect.stringMatching(/^no_access: /) });
    expect(store.wks[0]).toMatchObject({ status: 'failed', weekTo: '2026-12-27' });
    expect((await svc.meta(marketing)).weeks).toEqual([expect.objectContaining({ status: 'failed', error: expect.stringMatching(/^no_access/) })]);
    expect(gsc.calls).toHaveLength(0);
  });

  it('the stand-in is only used when SEO_RANKING_SOURCE=sample, which production never sets', () => {
    expect(isSampleSource({})).toBe(false);
    expect(isSampleSource({ SEO_RANKING_SOURCE: 'google' })).toBe(false);
    expect(isSampleSource({ SEO_RANKING_SOURCE: 'sample' })).toBe(true);
  });

  it('on the stand-in, the page says the figures are made up', async () => {
    const { svc } = make(KEYWORDS_FROM_FILE, new SampleSearchConsoleClient());
    expect((await svc.meta(marketing)).connection).toMatchObject({ connected: true, sample: true });
    const out = await svc.daily();
    expect(out.status).toBe('ready');
    const w = await svc.week('2026-12-27');
    expect(w.keywords).toHaveLength(72);
    expect(w.summary.notInGoogle).toBeGreaterThan(10);
    expect(w.summary.notInGoogle).toBeLessThan(62);
    // the whole 72 as the Excel file, without an error value
    const { name, buffer } = await svc.excel('2026-12-27');
    expect(name).toBe('Keywords_Ranking_072_globaltopgroup.com_21-12-2026_to_27-12-2026.xlsx');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const cells: string[] = [];
    wb.worksheets[0].eachRow((r) => r.eachCell((c) => { cells.push(String(c.text)); }));
    expect(cells.join('|')).not.toMatch(/#VALUE!|N\/A|NaN|Infinity|undefined/);
  });
});

describe('access', () => {
  it('the same people as the Content Planner reach the report: marketing staff and managers', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, SeoRankingController);
    expect([...roles].sort()).toEqual(['admin', 'manager', 'marketing', 'super_admin']);
    expect(roles).toEqual([...CONTENT_ROLES]);
    expect(isMarketingPath('/api/seo-ranking/meta')).toBe(false); // not behind the super-admin-only Marketing gate
  });

  it('only managers fetch a week again by hand', async () => {
    const { svc } = make();
    expect([...RUN_ROLES]).toEqual(['manager', 'admin', 'super_admin']);
    await expect(svc.runByHand(marketing)).rejects.toBeInstanceOf(ForbiddenException);
    expect((await svc.meta(marketing)).canRun).toBe(false);
    expect((await svc.meta(manager)).canRun).toBe(true);
    expect(await svc.runByHand(manager)).toMatchObject({ status: 'ready', weekTo: '2026-12-27' });
    expect((await svc.meta(manager)).weeks[0]).toMatchObject({ byHand: true });
  });

  it('a past week by hand must have ended on a Sunday at least three days back', async () => {
    const { svc } = make();
    await expect(svc.runByHand(manager, '2026-12-26')).rejects.toThrow(/ended on a Sunday/);
    await expect(svc.runByHand(manager, '2027-01-03')).rejects.toThrow(/ended on a Sunday/);
    expect(await svc.runByHand(manager, '2026-12-20')).toMatchObject({ status: 'ready', weekTo: '2026-12-20' });
  });

  it('the SEO people add and remove keywords; a removed one leaves past weeks as they were', async () => {
    const { svc } = make();
    await svc.daily();
    expect(await svc.addKeyword(marketing, '  Condo  JOMTIEN ')).toMatchObject({ number: 3, keyword: 'condo jomtien' });
    await expect(svc.addKeyword(marketing, 'condo pattaya')).rejects.toThrow('That keyword is already in the list');
    await expect(svc.addKeyword(marketing, '   ')).rejects.toThrow('Type a keyword');
    const list = await svc.keywords();
    expect(list.map((k) => [k.number, k.keyword])).toEqual([[1, 'condo pattaya'], [2, 'pattaya travel'], [3, 'condo jomtien']]);
    await svc.removeKeyword(marketing, list[0].id);
    expect((await svc.keywords()).map((k) => [k.number, k.keyword])).toEqual([[1, 'pattaya travel'], [2, 'condo jomtien']]);
    await expect(svc.removeKeyword(marketing, 'nope')).rejects.toThrow('That keyword is not in the list');
    expect((await svc.week('2026-12-27')).keywords.map((k) => k.keyword)).toEqual(['condo pattaya', 'pattaya travel']);
  });

  it('a week that is not a day is refused', async () => {
    const { svc } = make();
    await expect(svc.week('../etc')).rejects.toThrow('Pick a week');
  });
});

describe('the Google client', () => {
  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;
  const no = (status: number, body: string) => ({ ok: false, status, json: async () => ({}), text: async () => body }) as unknown as Response;

  it('signs in through Cloud Run\'s metadata server for the read-only Search Console scope: no key file', async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const http = (async (url: string, init?: RequestInit) => {
      seen.push({ url, init });
      if (url.startsWith('http://metadata.google.internal/')) return ok({ access_token: 't0k', expires_in: 3599 });
      return ok({ siteEntry: [{ siteUrl: 'https://globaltopgroup.com/', permissionLevel: 'siteRestrictedUser' }, { siteUrl: 'sc-domain:globaltopgroup.com', permissionLevel: 'siteRestrictedUser' }] });
    }) as unknown as typeof fetch;
    const c = new GoogleSearchConsoleClient(http);
    expect(await c.connect('globaltopgroup.com')).toEqual({ ok: true, siteUrl: 'sc-domain:globaltopgroup.com' });
    await c.connect('globaltopgroup.com');
    const tokenCalls = seen.filter((s) => s.url.startsWith('http://metadata.google.internal/'));
    expect(tokenCalls).toHaveLength(1); // kept until it expires
    expect(tokenCalls[0].url).toBe('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token?scopes=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fwebmasters.readonly');
    expect((tokenCalls[0].init?.headers as Record<string, string>)['Metadata-Flavor']).toBe('Google');
    expect((seen[1].init?.headers as Record<string, string>).Authorization).toBe('Bearer t0k');
  });

  it('asks searchanalytics.query for one search, by query and page', async () => {
    let sent: { url: string; body: Record<string, unknown> } | null = null;
    const http = (async (url: string, init?: RequestInit) => {
      if (url.startsWith('http://metadata')) return ok({ access_token: 't', expires_in: 3599 });
      sent = { url, body: JSON.parse(String(init?.body)) };
      return ok({ rows: [{ keys: ['condo pattaya', 'https://globaltopgroup.com/a/'], clicks: 1, impressions: 9, ctr: 0.11, position: 3.4 }, { keys: ['condo pattaya'] }] });
    }) as unknown as typeof fetch;
    const rows = await new GoogleSearchConsoleClient(http).query('sc-domain:globaltopgroup.com', 'condo pattaya', '2026-12-21', '2026-12-27');
    expect(rows).toEqual([{ page: 'https://globaltopgroup.com/a/', position: 3.4, impressions: 9, clicks: 1 }]);
    expect(sent!.url).toBe('https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aglobaltopgroup.com/searchAnalytics/query');
    expect(sent!.body).toEqual({
      startDate: '2026-12-21', endDate: '2026-12-27', type: 'web', dimensions: ['query', 'page'], rowLimit: 250,
      dimensionFilterGroups: [{ filters: [{ dimension: 'query', operator: 'equals', expression: 'condo pattaya' }] }],
    });
  });

  it('names why it cannot connect: off Cloud Run, the API switched off, or no access to the property', async () => {
    const offCloud = new GoogleSearchConsoleClient((async () => { throw new Error('ENOTFOUND metadata.google.internal'); }) as unknown as typeof fetch);
    expect(await offCloud.connect('globaltopgroup.com')).toMatchObject({ ok: false, reason: 'no_account' });
    const answer = (r: Response) => new GoogleSearchConsoleClient((async (url: string) => (url.startsWith('http://metadata') ? ok({ access_token: 't' }) : r)) as unknown as typeof fetch);
    expect(await answer(no(403, '{"error":{"status":"PERMISSION_DENIED","details":[{"reason":"SERVICE_DISABLED"}],"message":"Google Search Console API has not been used in project 1027220843311 before or it is disabled."}}')).connect('globaltopgroup.com'))
      .toMatchObject({ ok: false, reason: 'api_disabled' });
    expect(await answer(ok({ siteEntry: [] })).connect('globaltopgroup.com')).toMatchObject({ ok: false, reason: 'no_access' });
    expect(await answer(ok({ siteEntry: [{ siteUrl: 'sc-domain:globaltopgroup.com', permissionLevel: 'siteUnverifiedUser' }] })).connect('globaltopgroup.com'))
      .toMatchObject({ ok: false, reason: 'no_access' });
    expect(reasonOf(403, '{"error":{"message":"User does not have sufficient permission for site"}}')).toBe('no_access');
    expect(reasonOf(500, 'oops')).toBe('failed');
  });

  it('picks the Domain property first, then https, and ignores other sites', () => {
    expect(pickProperty('globaltopgroup.com', [{ siteUrl: 'http://globaltopgroup.com/' }, { siteUrl: 'https://www.globaltopgroup.com/' }])).toBe('https://www.globaltopgroup.com/');
    expect(pickProperty('globaltopgroup.com', [{ siteUrl: 'sc-domain:other.com' }])).toBeNull();
  });
});
