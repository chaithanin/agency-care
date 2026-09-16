import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RESPONDIO_DEFAULTS } from './respondio.constants';

// "Give up immediately" error — token bad / plan unsupported. The service records the sync as failed.
export class RespondIoAuthError extends Error {}

/**
 * Thin respond.io API v2 client. Handles Bearer auth, cursor pagination, and the documented retry
 * rules: 429 → wait Retry-After; 5xx → exponential backoff; 401/403 → stop immediately (never retry).
 * When no token is configured it does NOT throw on construction — callers check configured() first so
 * the app boots fine without the secret.
 */
@Injectable()
export class RespondIoClient {
  private readonly logger = new Logger(RespondIoClient.name);
  private readonly token?: string;
  private readonly base: string;
  private readonly timezone: string;
  private readonly pageSize: number;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;

  constructor(private config: ConfigService) {
    this.token = this.config.get<string>('RESPONDIO_API_TOKEN') || undefined;
    this.base = this.config.get<string>('RESPONDIO_API_BASE') || RESPONDIO_DEFAULTS.base;
    this.timezone = this.config.get<string>('RESPONDIO_TIMEZONE') || RESPONDIO_DEFAULTS.timezone;
    this.pageSize = Number(this.config.get('RESPONDIO_PAGE_SIZE')) || RESPONDIO_DEFAULTS.pageSize;
    this.maxRetries = Number(this.config.get('RESPONDIO_MAX_RETRIES')) || RESPONDIO_DEFAULTS.maxRetries;
    this.timeoutMs = Number(this.config.get('RESPONDIO_TIMEOUT_MS')) || RESPONDIO_DEFAULTS.timeoutMs;
  }

  configured(): boolean {
    return !!this.token;
  }

  private sleep(ms: number) {
    return new Promise((r) => setTimeout(r, ms));
  }

  private async request<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.token) throw new RespondIoAuthError('RESPONDIO_API_TOKEN is not configured');
    let attempt = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
      let res: Response;
      try {
        res = await fetch(`${this.base}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${this.token}`,
            'Content-Type': 'application/json',
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: ctrl.signal,
        });
      } catch (e) {
        clearTimeout(timer);
        if (attempt++ >= this.maxRetries) throw new Error(`respond.io network error: ${(e as Error).message}`);
        await this.sleep(500 * 2 ** (attempt - 1));
        continue;
      }
      clearTimeout(timer);

      if (res.status === 401 || res.status === 403) {
        throw new RespondIoAuthError(`respond.io ${res.status} — token invalid or plan unsupported (not retried)`);
      }
      if (res.status === 429) {
        const retryAfter = Number(res.headers.get('Retry-After')) || 2;
        if (attempt++ >= this.maxRetries) throw new Error('respond.io rate limit — retries exhausted');
        await this.sleep(retryAfter * 1000);
        continue;
      }
      if (res.status >= 500) {
        if (attempt++ >= this.maxRetries) throw new Error(`respond.io ${res.status} — server error, retries exhausted`);
        await this.sleep(500 * 2 ** (attempt - 1));
        continue;
      }
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`respond.io ${res.status}: ${txt.slice(0, 200)}`);
      }
      return (await res.json().catch(() => ({}))) as T;
    }
  }

  // ── Workspace ──────────────────────────────────────────────────────────────
  async listChannels(): Promise<any[]> {
    const r = await this.request<any>('GET', '/space/channel');
    return Array.isArray(r?.items) ? r.items : Array.isArray(r) ? r : [];
  }
  async listUsers(): Promise<any[]> {
    const r = await this.request<any>('GET', '/space/user');
    return Array.isArray(r?.items) ? r.items : Array.isArray(r) ? r : [];
  }
  async listCustomFields(): Promise<any[]> {
    const r = await this.request<any>('GET', '/space/custom_field');
    return Array.isArray(r?.items) ? r.items : Array.isArray(r) ? r : [];
  }

  // ── Contacts (cursor-paginated) ──────────────────────────────────────────────
  // "All contacts" filter = firstName exists. limit + cursorId are query params.
  private allContactsBody() {
    return {
      search: '',
      timezone: this.timezone,
      filter: { $and: [{ category: 'contactField', field: 'firstName', operator: 'exists', value: null }] },
    };
  }

  /** Yields every contact, following the cursor until exhausted. */
  async *iterateContacts(): AsyncGenerator<any> {
    let cursorId: string | null = null;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const q = new URLSearchParams({ limit: String(this.pageSize) });
      if (cursorId) q.set('cursorId', cursorId);
      const r = await this.request<any>('POST', `/contact/list?${q}`, this.allContactsBody());
      const items: any[] = Array.isArray(r?.items) ? r.items : [];
      for (const it of items) yield it;
      const next: string | null = r?.pagination?.next ?? null;
      if (!next || !items.length) break;
      const m = /cursorId=([^&]+)/.exec(next);
      cursorId = m ? decodeURIComponent(m[1]) : null;
      if (!cursorId) break;
    }
  }

  getContact(identifier: string): Promise<any> {
    return this.request('GET', `/contact/${encodeURIComponent(identifier)}`);
  }
  async listContactChannels(identifier: string): Promise<any[]> {
    const r = await this.request<any>('GET', `/contact/${encodeURIComponent(identifier)}/channels`);
    return Array.isArray(r?.items) ? r.items : Array.isArray(r) ? r : [];
  }
  async listContactMessages(identifier: string, limit: number): Promise<any[]> {
    const q = new URLSearchParams({ limit: String(limit) });
    const r = await this.request<any>('GET', `/contact/${encodeURIComponent(identifier)}/message/list?${q}`);
    return Array.isArray(r?.items) ? r.items : Array.isArray(r) ? r : [];
  }
}
