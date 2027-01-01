/**
 * Google Search Console, read-only (owner, 2026-12-31: "Google Search Console API").
 *
 * Signed in as the Cloud Run service's own account, through application default credentials: Cloud
 * Run's metadata server hands out an access token for the scope asked for. No key file and no new
 * secret. For this to work the owner does two things once, outside the app:
 *  1. adds the service's account as a Restricted (read-only) user on the globaltopgroup.com property;
 *  2. enables the Search Console API in the Google Cloud project.
 * Until then every call answers "not connected", with the reason, and the page says so.
 *
 * Plain `fetch`, as api/src/assistant/gemini-call.ts reaches the metadata server: no new package.
 */
import type { GscRow } from './seo-ranking.rules';

export type NotConnectedReason = 'no_account' | 'api_disabled' | 'no_access' | 'failed';

export type Connection =
  | { ok: true; siteUrl: string; sample?: boolean }
  | { ok: false; reason: NotConnectedReason; detail: string };

export interface SearchConsoleClient {
  /** Which Search Console property covers the site, or why it cannot be read. */
  connect(site: string): Promise<Connection>;
  /** One search's rows over a span of days, one per URL (dimensions query + page). */
  query(siteUrl: string, keyword: string, from: string, to: string): Promise<GscRow[]>;
  /** Has Google any figures yet for this day? (Its data is about two days behind.) */
  hasDay(siteUrl: string, day: string): Promise<boolean>;
}

/** What the page says for each reason. */
export const REASON_TEXT: Record<NotConnectedReason, string> = {
  no_account: 'The app is not running on Google Cloud here, so it has no Google account to sign in with.',
  api_disabled: 'The Search Console API is switched off in the Google Cloud project.',
  no_access: "The app's Google account has not been added to the globaltopgroup.com property in Search Console.",
  failed: 'Search Console could not be reached.',
};

export class NotConnectedError extends Error {
  constructor(readonly reason: NotConnectedReason, detail: string) { super(detail); this.name = 'NotConnectedError'; }
}

const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const TOKEN_URL = `http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token?scopes=${encodeURIComponent(SCOPE)}`;
const API = 'https://www.googleapis.com/webmasters/v3';

/**
 * The property for the site among those the account can read. A Domain property covers every
 * address of the site, so it comes first; then the URL-prefix ones, https before http.
 */
export function pickProperty(site: string, entries: ReadonlyArray<{ siteUrl?: string; permissionLevel?: string }>): string | null {
  const host = site.replace(/^www\./, '').toLowerCase();
  const usable = entries.filter((e) => e?.siteUrl && e.permissionLevel !== 'siteUnverifiedUser').map((e) => String(e.siteUrl));
  const order = [`sc-domain:${host}`, `https://${host}/`, `https://www.${host}/`, `http://${host}/`, `http://www.${host}/`];
  for (const want of order) {
    const hit = usable.find((u) => u.toLowerCase() === want);
    if (hit) return hit;
  }
  return null;
}

/** Google's error answer, as the reason the page shows. */
export function reasonOf(status: number, body: string): NotConnectedReason {
  if (status === 403 && /SERVICE_DISABLED|accessNotConfigured|has not been used in project|is disabled/i.test(body)) return 'api_disabled';
  if (status === 403 || status === 401) return 'no_access';
  return 'failed';
}

type Fetch = typeof fetch;

export class GoogleSearchConsoleClient implements SearchConsoleClient {
  private token: { value: string; until: number } | null = null;

  constructor(private readonly http: Fetch = fetch, private readonly now: () => number = Date.now) {}

  private async accessToken(): Promise<string> {
    if (this.token && this.token.until > this.now()) return this.token.value;
    let r: Response;
    try {
      r = await this.http(TOKEN_URL, { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(5_000) });
    } catch {
      throw new NotConnectedError('no_account', 'No metadata server: not running on Cloud Run');
    }
    if (!r.ok) throw new NotConnectedError('no_account', `Metadata server answered ${r.status}`);
    const j = (await r.json()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new NotConnectedError('no_account', 'Metadata server gave no token');
    this.token = { value: j.access_token, until: this.now() + Math.max(60, (j.expires_in ?? 300) - 60) * 1000 };
    return j.access_token;
  }

  private async call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const token = await this.accessToken();
    let r: Response;
    try {
      r = await this.http(`${API}${path}`, {
        method: init.method ?? 'GET',
        headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (e) {
      throw new NotConnectedError('failed', `Search Console: ${(e as Error).message}`);
    }
    if (!r.ok) {
      const text = (await r.text().catch(() => '')).slice(0, 600);
      throw new NotConnectedError(reasonOf(r.status, text), `Search Console answered ${r.status}: ${text.replace(/\s+/g, ' ')}`);
    }
    return (await r.json()) as T;
  }

  async connect(site: string): Promise<Connection> {
    try {
      const j = await this.call<{ siteEntry?: { siteUrl?: string; permissionLevel?: string }[] }>('/sites');
      const siteUrl = pickProperty(site, j.siteEntry ?? []);
      if (!siteUrl) return { ok: false, reason: 'no_access', detail: `No Search Console property for ${site} is shared with the app's account` };
      return { ok: true, siteUrl };
    } catch (e) {
      if (e instanceof NotConnectedError) return { ok: false, reason: e.reason, detail: e.message };
      return { ok: false, reason: 'failed', detail: (e as Error).message };
    }
  }

  async query(siteUrl: string, keyword: string, from: string, to: string): Promise<GscRow[]> {
    const j = await this.call<{ rows?: { keys?: string[]; clicks?: number; impressions?: number; position?: number }[] }>(
      `/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
      {
        method: 'POST',
        body: {
          startDate: from, endDate: to, type: 'web', dimensions: ['query', 'page'], rowLimit: 250,
          dimensionFilterGroups: [{ filters: [{ dimension: 'query', operator: 'equals', expression: keyword }] }],
        },
      },
    );
    return (j.rows ?? [])
      .filter((x) => Array.isArray(x.keys) && x.keys[1])
      .map((x) => ({ page: String(x.keys![1]), position: Number(x.position ?? 0), impressions: Number(x.impressions ?? 0), clicks: Number(x.clicks ?? 0) }));
  }

  async hasDay(siteUrl: string, day: string): Promise<boolean> {
    const j = await this.call<{ rows?: unknown[] }>(`/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
      method: 'POST', body: { startDate: day, endDate: day, type: 'web', dimensions: ['date'], rowLimit: 1 },
    });
    return (j.rows ?? []).length > 0;
  }
}
