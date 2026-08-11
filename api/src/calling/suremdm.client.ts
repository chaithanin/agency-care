import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';

/**
 * SureMDM (42Gears) call-log source. JSON API with HTTP Basic auth (account
 * username:password) + `ApiKey` header — confirmed by live console traffic + direct calls:
 *   devices : POST /api/device        { ID:'AllDevices', ... } → rows[].DeviceID / DeviceName / PhoneNumber
 *   calls   : GET  /api/calllog/{DeviceID} → { rows: [{ ID, CallType, Name, PhoneNumber, Date, Duration }] }
 * Inert until base URL + API key + username + password are all set:
 *   SUREMDM_BASE_URL   https://chaithanin.in.suremdm.io
 *   SUREMDM_API_KEY    account API key
 *   SUREMDM_USERNAME   SureMDM console login
 *   SUREMDM_PASSWORD   SureMDM console password
 *   SUREMDM_DEVICE_ID  (optional) sync a single device GUID instead of sweeping all
 */
@Injectable()
export class SureMdmClient {
  private readonly logger = new Logger('SureMdmClient');

  get baseUrl(): string { return (process.env.SUREMDM_BASE_URL ?? '').replace(/\/+$/, ''); }
  get apiKey(): string { return process.env.SUREMDM_API_KEY ?? ''; }
  get username(): string { return process.env.SUREMDM_USERNAME ?? ''; }
  get password(): string { return process.env.SUREMDM_PASSWORD ?? ''; }
  get connected(): boolean { return !!this.baseUrl && !!this.apiKey && !!this.username && !!this.password; }

  private assert() {
    if (!this.connected) throw new ServiceUnavailableException('SureMDM not connected yet — set SUREMDM_BASE_URL + SUREMDM_API_KEY + SUREMDM_USERNAME + SUREMDM_PASSWORD');
  }

  private headers(json = false): Record<string, string> {
    const basic = Buffer.from(`${this.username}:${this.password}`).toString('base64');
    return { ApiKey: this.apiKey, Authorization: `Basic ${basic}`, Accept: 'application/json', ...(json ? { 'Content-Type': 'application/json' } : {}) };
  }

  private async req<T>(method: string, path: string, body?: Record<string, unknown>, params: Record<string, string | number> = {}): Promise<T> {
    this.assert();
    const qs = Object.entries(params).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
    const url = `${this.baseUrl}/${path.replace(/^\/+/, '')}${qs ? `?${qs}` : ''}`;
    const res = await fetch(url, { method, headers: this.headers(!!body), ...(body ? { body: JSON.stringify(body) } : {}) });
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      this.logger.warn(`SureMDM ${method} ${path} → HTTP ${res.status}: ${t.slice(0, 200)}`);
      throw new ServiceUnavailableException(`SureMDM ${method} ${path} failed: HTTP ${res.status} ${t.slice(0, 120)}`);
    }
    if (res.status === 204) return { rows: [] } as unknown as T;
    return res.json() as Promise<T>;
  }

  /** GET — used by the call-log endpoint /api/device/calllog. */
  get<T = unknown>(path: string, params: Record<string, string | number> = {}): Promise<T> { return this.req<T>('GET', path, undefined, params); }
  /** POST — /api/device and other action endpoints. */
  post<T = unknown>(path: string, body: Record<string, unknown> = {}): Promise<T> { return this.req<T>('POST', path, body); }
}
