/**
 * Zoho CRM connection — the rules, no I/O (owner, 2026-11-26: "Connect" button in Agency Care,
 * tokens never seen by a person; brief "Marketing Intelligence & Customer Data Integration").
 *
 * READ-ONLY by construction: every scope requested ends in `.READ`, and a test pins it. Agency Care
 * never writes to Zoho; the brief forbids changing Zoho data without approval, and a token that
 * cannot write is the strongest form of that promise.
 */

/** Exactly what is asked of Zoho. Each one read-only; `bulk.READ` is for the first import, later. */
export const ZOHO_SCOPES = [
  'ZohoCRM.org.READ',
  'ZohoCRM.users.READ',
  'ZohoCRM.modules.READ',
  'ZohoCRM.settings.modules.READ',
  'ZohoCRM.settings.fields.READ',
  'ZohoCRM.settings.layouts.READ',
  'ZohoCRM.coql.READ',
  'ZohoCRM.bulk.READ',
] as const;

/** The modules the connection test counts. Counts only — no record leaves Zoho in a test. */
export const ZOHO_TEST_MODULES = ['Leads', 'Contacts', 'Accounts', 'Deals', 'Calls', 'Events', 'Tasks', 'Campaigns'] as const;

export const DEFAULT_ACCOUNTS_URL = 'https://accounts.zoho.com';

/**
 * Zoho runs one accounts server and one API host per data centre. Both come back from Zoho itself
 * (the callback's `accounts-server`, the token's `api_domain`), so both are checked against Zoho's
 * own hosts before anything is sent to them — a forged callback must not make the server post a
 * client secret or a token to some other host.
 */
const DC = '(com|eu|in|com\\.au|jp|com\\.cn|ca|sa|uk)';
const ACCOUNTS_HOST = new RegExp(`^accounts\\.zoho\\.${DC}$`);
const API_HOST = new RegExp(`^(www\\.)?zohoapis\\.${DC}$`);

function httpsHost(url: string | null | undefined): string | null {
  try {
    const u = new URL(String(url ?? ''));
    return u.protocol === 'https:' && !u.port && (u.pathname === '/' || u.pathname === '') && !u.search ? u.hostname : null;
  } catch {
    return null;
  }
}

export function isZohoAccountsUrl(url: string | null | undefined): boolean {
  const h = httpsHost(url);
  return !!h && ACCOUNTS_HOST.test(h);
}

export function isZohoApiDomain(url: string | null | undefined): boolean {
  const h = httpsHost(url);
  return !!h && API_HOST.test(h);
}

/** `https://accounts.zoho.com/` → `https://accounts.zoho.com` (no trailing slash, origin only). */
export function originOf(url: string): string {
  return new URL(url).origin;
}

export function authorizeUrl(accountsUrl: string, clientId: string, redirectUri: string, state: string): string {
  const q = new URLSearchParams({
    scope: ZOHO_SCOPES.join(','),
    client_id: clientId,
    response_type: 'code',
    // offline + consent: Zoho only returns a refresh token on a consent screen
    access_type: 'offline',
    prompt: 'consent',
    redirect_uri: redirectUri,
    state,
  });
  return `${originOf(accountsUrl)}/oauth/v2/auth?${q.toString()}`;
}

export interface TokenResult {
  ok: boolean;
  accessToken?: string;
  refreshToken?: string;
  apiDomain?: string;
  expiresIn?: number;
  error?: string;
}

/**
 * Zoho answers 200 even for a refused code, with `{ error: "invalid_code" }`. A response is good
 * only with an access token, and an api_domain that is really Zoho's.
 */
export function parseTokenResponse(status: number, body: unknown): TokenResult {
  const b = (body ?? {}) as Record<string, unknown>;
  if (status !== 200 || typeof b.error === 'string' || typeof b.access_token !== 'string') {
    return { ok: false, error: typeof b.error === 'string' ? b.error : `Zoho answered ${status}` };
  }
  const apiDomain = typeof b.api_domain === 'string' ? b.api_domain : undefined;
  if (apiDomain && !isZohoApiDomain(apiDomain)) return { ok: false, error: 'Zoho returned an unexpected API host' };
  return {
    ok: true,
    accessToken: b.access_token,
    refreshToken: typeof b.refresh_token === 'string' ? b.refresh_token : undefined,
    apiDomain: apiDomain ? originOf(apiDomain) : undefined,
    expiresIn: typeof b.expires_in === 'number' ? b.expires_in : undefined,
  };
}

/** Read the granted scopes back as a list, whatever separator Zoho used. */
export function scopeList(raw: unknown): string[] {
  return String(raw ?? '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
}
