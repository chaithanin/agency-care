import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';

/**
 * Outbound HTTP client for Mango Anywhere ERP (chaithanin.mangoanywhere.com).
 *
 * REST, Bearer token, GET with skip/take pagination:
 *   GET {base}/{SERVICE}/{MODULE}/{ACTION}?skip=0&take=100&field=...&active=Y
 *
 * PREPARED, not connected: stays inert until the base URL(s) + token are set.
 * Mango has TWO bases: `service` (customers/chat) and `re` (property: units/projects/bookings).
 * Config (env / Secret Manager):
 *   MANGO_BASE_URL     service base — https://chaithanin.mangoanywhere.com/production.service
 *   MANGO_RE_BASE_URL  real-estate base — https://chaithanin.mangoanywhere.com/production.re
 *   MANGO_API_TOKEN    Bearer token id (shared)
 *   MANGO_CLIENT_ID    e.g. apiallkons   (optional header)
 */
export type MangoBase = 'service' | 're';

@Injectable()
export class MangoClient {
  private readonly logger = new Logger('MangoClient');

  get baseUrl(): string { return (process.env.MANGO_BASE_URL ?? '').replace(/\/+$/, ''); }
  get reBaseUrl(): string { return (process.env.MANGO_RE_BASE_URL ?? '').replace(/\/+$/, ''); }
  get token(): string { return process.env.MANGO_API_TOKEN ?? ''; }
  get clientId(): string { return process.env.MANGO_CLIENT_ID ?? ''; }
  baseFor(kind: MangoBase): string { return kind === 're' ? this.reBaseUrl : this.baseUrl; }
  get connected(): boolean { return !!this.baseUrl && !!this.token; }
  get reConnected(): boolean { return !!this.reBaseUrl && !!this.token; }

  private assert(kind: MangoBase) {
    if (!this.baseFor(kind) || !this.token) {
      throw new ServiceUnavailableException(`Mango ${kind} not connected yet — set ${kind === 're' ? 'MANGO_RE_BASE_URL' : 'MANGO_BASE_URL'} + MANGO_API_TOKEN`);
    }
  }

  /** Build the full URL: base + path + querystring. */
  private url(kind: MangoBase, path: string, params: Record<string, string | number | boolean | undefined> = {}): string {
    const qs = Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&');
    return `${this.baseFor(kind)}/${path.replace(/^\/+/, '')}${qs ? `?${qs}` : ''}`;
  }

  /** Raw GET → parsed JSON. Throws on non-2xx. */
  async get<T = unknown>(path: string, params: Record<string, string | number | boolean | undefined> = {}, kind: MangoBase = 'service'): Promise<T> {
    this.assert(kind);
    const url = this.url(kind, path, params);
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/json',
        ...(this.clientId ? { 'X-Client-Id': this.clientId } : {}),
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      this.logger.warn(`Mango GET ${path} → HTTP ${res.status}: ${body.slice(0, 200)}`);
      throw new ServiceUnavailableException(`Mango GET ${path} failed: HTTP ${res.status}`);
    }
    return res.json() as Promise<T>;
  }

  /**
   * Fetch every page of a *_ReadList endpoint (skip/take), stopping when a short page returns.
   * Returns the flat array. Extracts rows from common envelope shapes (data/rows/items/result).
   */
  async getAll(path: string, params: Record<string, string | number | boolean | undefined> = {}, kind: MangoBase = 'service', pageSize = 100, maxPages = 200): Promise<any[]> {
    const out: any[] = [];
    for (let page = 0; page < maxPages; page++) {
      const raw: any = await this.get(path, { ...params, skip: page * pageSize, take: pageSize }, kind);
      const rows: any[] = Array.isArray(raw) ? raw : (raw?.data ?? raw?.rows ?? raw?.items ?? raw?.result ?? []);
      out.push(...rows);
      if (rows.length < pageSize) break;
    }
    return out;
  }
}
