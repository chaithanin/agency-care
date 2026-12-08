import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RESPONDIO_DEFAULTS } from './respondio.constants';
import { cursorOf } from './respondio-sync.rules';

// "Give up immediately" error — token bad / plan unsupported. The service records the sync as failed.
export class RespondIoAuthError extends Error {}
/** respond.io answered, and refused this one request (4xx): asking again gets the same answer. */
export class RespondIoRefusedError extends Error {
  constructor(readonly status: number, detail: string) { super(`respond.io ${status}: ${detail}`); }
}
/** Asked to wait longer than this, the run stops and the next one (15 minutes on) goes on. */
const MAX_WAIT_SECONDS = 60;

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
  /** When the next request may start: respond.io allows 5 a second, this keeps to 4. */
  private nextAt = 0;

  constructor(private config: ConfigService) {
    this.token = this.config.get<string>('RESPONDIO_API_TOKEN') || undefined;
    this.base = this.config.get<string>('RESPONDIO_API_BASE') || RESPONDIO_DEFAULTS.base;
    this.timezone = this.config.get<string>('RESPONDIO_TIMEZONE') || RESPONDIO_DEFAULTS.timezone;
    // the documented limit is "below 100"
    this.pageSize = Math.min(99, Number(this.config.get('RESPONDIO_PAGE_SIZE')) || RESPONDIO_DEFAULTS.pageSize);
    this.maxRetries = Number(this.config.get('RESPONDIO_MAX_RETRIES')) || RESPONDIO_DEFAULTS.maxRetries;
    this.timeoutMs = Number(this.config.get('RESPONDIO_TIMEOUT_MS')) || RESPONDIO_DEFAULTS.timeoutMs;
  }

  configured(): boolean {
    return !!this.token;
  }

  /** A wait; its own method so a test need not really wait. */
  protected sleep(ms: number): Promise<unknown> {
    return new Promise((r) => setTimeout(r, ms));
  }

  /** One after another, however many callers there are. */
  private async turn() {
    const now = Date.now();
    const at = Math.max(now, this.nextAt);
    this.nextAt = at + RESPONDIO_DEFAULTS.gapMs;
    if (at > now) await this.sleep(at - now);
  }

  private async request<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.token) throw new RespondIoAuthError('RESPONDIO_API_TOKEN is not configured');
    let attempt = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      await this.turn();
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
        if (attempt++ >= this.maxRetries || retryAfter > MAX_WAIT_SECONDS) throw new Error('respond.io rate limit (429) — retries exhausted');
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
        throw new RespondIoRefusedError(res.status, txt.slice(0, 200));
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
  private async contactPage(filter: unknown, cursorId: string | null): Promise<{ items: any[]; next: string | null }> {
    const q = new URLSearchParams({ limit: String(this.pageSize) });
    if (cursorId) q.set('cursorId', cursorId);
    const r = await this.request<any>('POST', `/contact/list?${q}`, { search: '', timezone: this.timezone, filter });
    return { items: Array.isArray(r?.items) ? r.items : [], next: cursorOf(r?.pagination?.next) };
  }

  /**
   * Every contact, a page at a time. The documented filter for "all" is an empty one. "First name
   * exists", which was used before, leaves out contacts that have only a number; it stays as the way
   * back if the empty filter is refused or finds nobody.
   */
  async *contactPages(): AsyncGenerator<any[]> {
    let filter: unknown = { $and: [] };
    const named = { $and: [{ category: 'contactField', field: 'firstName', operator: 'exists', value: null }] };
    let page = await this.contactPage(filter, null).catch((e) => {
      if (e instanceof RespondIoRefusedError) return null;
      throw e;
    });
    if (!page?.items.length) { filter = named; page = await this.contactPage(filter, null); }
    let cursor: string | null = null;
    while (page.items.length) {
      yield page.items;
      if (!page.next || page.next === cursor) break;
      cursor = page.next;
      page = await this.contactPage(filter, cursor);
    }
  }

  async listContactChannels(identifier: string): Promise<any[]> {
    const r = await this.request<any>('GET', `/contact/${encodeURIComponent(identifier)}/channels`);
    return Array.isArray(r?.items) ? r.items : Array.isArray(r) ? r : [];
  }

  /** One page of a contact's messages (50 at most), and where the next one starts. */
  async messagePage(identifier: string, cursorId: string | null): Promise<{ items: any[]; next: string | null }> {
    const q = new URLSearchParams({ limit: String(RESPONDIO_DEFAULTS.messagePageSize) });
    if (cursorId) q.set('cursorId', cursorId);
    const r = await this.request<any>('GET', `/contact/${encodeURIComponent(identifier)}/message/list?${q}`);
    return { items: Array.isArray(r?.items) ? r.items : Array.isArray(r) ? r : [], next: cursorOf(r?.pagination?.next) };
  }
}
