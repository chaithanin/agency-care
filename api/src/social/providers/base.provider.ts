import { SocialError, SocialErrorCode } from './social-provider.interface';

// Shared helpers for real adapters: env-based config, fetch-with-JSON, and HTTP→SocialError mapping.
// Node 22 provides global fetch. Real adapters are only reached when isConfigured() is true AND
// SOCIAL_MEDIA_MOCK_MODE !== 'true' (see provider.factory.ts).

export interface OAuthAppConfig {
  clientId?: string;
  clientSecret?: string;
}

export abstract class BaseProvider {
  protected cfg(idKey: string, secretKey: string): OAuthAppConfig {
    return { clientId: process.env[idKey], clientSecret: process.env[secretKey] };
  }

  protected configured(idKey: string, secretKey: string): boolean {
    return !!process.env[idKey] && !!process.env[secretKey];
  }

  protected notConfigured(platform: string): never {
    throw new SocialError('NOT_CONFIGURED',
      `${platform} is not configured — set its CLIENT_ID/CLIENT_SECRET (Secret Manager) or enable SOCIAL_MEDIA_MOCK_MODE.`,
      false, 'Add the platform credentials and redeploy.');
  }

  /** GET/POST JSON with a timeout; maps common HTTP failures to the retryable taxonomy. */
  protected async http<T = any>(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 20000);
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: ctrl.signal });
    } catch (e: any) {
      throw new SocialError('NETWORK_ERROR', `Network error calling platform: ${e?.message ?? e}`, true,
        'Temporary network issue — will retry.');
    } finally {
      clearTimeout(t);
    }
    const text = await res.text();
    let json: any = undefined;
    try { json = text ? JSON.parse(text) : undefined; } catch { /* non-JSON */ }
    if (!res.ok) {
      throw this.mapHttpError(res.status, json ?? text);
    }
    return json as T;
  }

  protected mapHttpError(status: number, body: any): SocialError {
    const msg = typeof body === 'string' ? body : (body?.error?.message ?? body?.error_description ?? body?.message ?? `HTTP ${status}`);
    let code: SocialErrorCode = 'PLATFORM_ERROR';
    let retryable = false;
    if (status === 401) { code = 'AUTH_ERROR'; }
    else if (status === 403) { code = 'PERMISSION_DENIED'; }
    else if (status === 429) { code = 'RATE_LIMIT'; retryable = true; }
    else if (status >= 500) { code = 'PLATFORM_ERROR'; retryable = true; }
    // Token-expiry signalling varies per platform; callers may re-tag as TOKEN_EXPIRED.
    return new SocialError(code, `Platform error (${status}): ${msg}`, retryable);
  }

  protected form(params: Record<string, string | undefined>): string {
    return Object.entries(params)
      .filter(([, v]) => v != null)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v as string)}`)
      .join('&');
  }
}
