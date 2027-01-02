/**
 * MangoClient — read-only session against Mango RE, one company (maincode) at a time.
 *
 * Ported from CollectPro's working client (crm/api/src/mango/mango.client.ts) deliberately
 * unchanged in mechanics, because every line of it was learned from the live system and getting
 * any of them wrong fails in a way that looks like "no data" rather than an error:
 *
 *  - the login page is a Vue app that POSTs `authentication/login_do` as JSON, not an ASP.NET form;
 *  - the session is spread across several cookies and some are set on a 302, so redirects are
 *    followed BY HAND with `redirect: 'manual'` and every hop's cookies collected. A plain
 *    `fetch` with follow swallows the Set-Cookie headers in between;
 *  - `login_do` answering success does not mean the data endpoints will answer, so `AuthStatus` is
 *    checked as well;
 *  - HTML where JSON was expected means the session lapsed or the account lacks the right, NOT an
 *    empty result. It is thrown, never read as zero rows.
 *
 * Read-only: this class only ever GETs, or POSTs a report's search criteria. Nothing here writes to
 * Mango, and nothing in Agency Care should ever make it.
 */

const DEFAULT_BASE = 'https://chaithanin.mangoanywhere.com/production.re';
const MAX_REDIRECTS = 5;

/**
 * What a failed connection to Mango was, in words (2027-01-02). Node's fetch says only "fetch
 * failed" and keeps the reason in `cause`; for two days the log said just that, while Mango was
 * refusing this server's shared Google Cloud addresses (every try ended at the 10 s connect timeout).
 */
export function mangoNetworkWords(e: unknown, url: string): string {
  const err = (e ?? {}) as { message?: string; cause?: { code?: string; message?: string } };
  const code = String(err.cause?.code ?? '');
  let host = url;
  try { host = new URL(url).host; } catch { /* keep the text as it is */ }
  const why = code === 'UND_ERR_CONNECT_TIMEOUT' ? 'no answer within the 10 s connect timeout'
    : code === 'ECONNREFUSED' ? 'the connection was refused'
      : code === 'ENOTFOUND' || code === 'EAI_AGAIN' ? 'its name could not be looked up'
        : code === 'ECONNRESET' || code === 'UND_ERR_SOCKET' ? 'the connection was cut'
          : /CERT|SSL|TLS|VERIFY|ISSUER|SIGNATURE/i.test(code) ? 'its certificate was not accepted'
            : err.cause?.message || err.message || 'no reason given';
  const blocked = code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ECONNREFUSED'
    ? ' If Mango blocks this server, it must allow the fixed outgoing address agency-care-egress (Cloud NAT).'
    : '';
  return `Mango: could not reach ${host} - ${why}${code ? ` [${code}]` : ''}.${blocked}`;
}

class CookieJar {
  private cookies = new Map<string, string>();

  collect(res: Response) {
    const lines = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
    for (const line of lines) {
      const [pair] = String(line).split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }

  header() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

export class MangoClient {
  private jar = new CookieJar();
  private baseUrl: string;

  constructor(readonly maincode = 'MG1', baseUrl = process.env.MANGO_BASE_URL || DEFAULT_BASE) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private headers(extra: Record<string, string> = {}) {
    const h: Record<string, string> = {
      Accept: 'application/json, text/html, */*',
      'X-Requested-With': 'XMLHttpRequest',
      'User-Agent': 'AgencyCare-MangoRead/1.0',
      ...extra,
    };
    const cookie = this.jar.header();
    if (cookie) h.Cookie = cookie;
    return h;
  }

  /** Follows redirects itself so no cookie set along the way is lost. */
  private async request(pathname: string, opts: { method?: string; body?: string; headers?: Record<string, string> } = {}) {
    let url = pathname.startsWith('http') ? pathname : `${this.baseUrl}/${pathname.replace(/^\/+/, '')}`;
    let method = opts.method ?? 'GET';
    let body = opts.body;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let res: Response;
      try {
        res = await fetch(url, { method, body, headers: this.headers(opts.headers), redirect: 'manual' });
      } catch (e) {
        throw new Error(mangoNetworkWords(e, url));
      }
      this.jar.collect(res);
      if (![301, 302, 303, 307, 308].includes(res.status)) return res;
      const loc = res.headers.get('location');
      if (!loc) return res;
      url = new URL(loc, url).toString();
      if (res.status !== 307 && res.status !== 308) {
        method = 'GET';
        body = undefined;
      }
    }
    throw new Error(`Mango: more than ${MAX_REDIRECTS} redirects (${url})`);
  }

  async login(userid: string, userpass: string) {
    const page = await this.request('Authentication/LogIn');
    const html = await page.text();
    if (!html.includes('login_do')) {
      throw new Error('Mango: the login page is not the login_do kind — Mango changed and this client needs updating');
    }

    const payload = { userid, userpass, maincode: this.maincode };
    let res = await this.request('authentication/login_do', {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json' },
    });
    let env = await this.envelope(res);
    if (!env) {
      // the form shape, kept as the fallback CollectPro needed against some deployments
      res = await this.request('authentication/login_do', {
        method: 'POST',
        body: new URLSearchParams(payload as unknown as Record<string, string>).toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      env = await this.envelope(res);
    }
    if (!env) throw new Error(`Mango: login_do did not answer an envelope (HTTP ${res.status})`);
    if (!env.success) throw new Error(`Mango: login refused ${env.error ?? ''} ${env.error_type ?? ''}`.trim());

    const auth = await this.request('api/public/AuthStatus');
    if (!(auth.headers.get('content-type') ?? '').includes('json')) {
      throw new Error('Mango: AuthStatus did not answer JSON — the session did not take, or this account lacks the right');
    }
  }

  private async envelope(res: Response): Promise<{ success: boolean; error?: string; error_type?: string } | null> {
    if (!(res.headers.get('content-type') ?? '').includes('json')) return null;
    try {
      const j = await res.json() as { success?: boolean };
      return typeof j?.success === 'boolean' ? j as { success: boolean } : null;
    } catch {
      return null;
    }
  }

  private async expectJson(res: Response, label: string) {
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('json')) {
      const head = (await res.text()).slice(0, 200).replace(/\s+/g, ' ');
      throw new Error(`Mango: ${label} → HTTP ${res.status} ${ct || 'unknown type'} (not JSON): ${head}`);
    }
    return res.json() as Promise<Record<string, unknown>>;
  }

  async getJson(pathname: string) {
    return this.expectJson(await this.request(pathname), pathname);
  }

  async postJson(pathname: string, body: unknown) {
    const res = await this.request(pathname, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    });
    return this.expectJson(res, pathname);
  }
}

/** The companies to read, from the environment — the same four CollectPro reads. */
export function mangoMaincodes(env: Record<string, string | undefined> = process.env): string[] {
  return String(env.MANGO_MAINCODE || 'MG1,MG2,MG3,MG4')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Credentials, trimmed. A secret made from a file usually carries a trailing newline, and a
 * password with \n on the end fails login with a message that says nothing about why.
 */
export function mangoCredentials(env: Record<string, string | undefined> = process.env) {
  const trim = (v?: string) => String(v ?? '').replace(/[\r\n]+$/, '');
  return { user: trim(env.MANGO_USER), pass: trim(env.MANGO_PASS) };
}

export function mangoConnected(env: Record<string, string | undefined> = process.env): boolean {
  const { user, pass } = mangoCredentials(env);
  return !!user && !!pass;
}
