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

  /**
   * SureMDM refused the credentials this instance is holding (2026-10-08).
   *
   * Measured, not guessed: **120 identical failures over 128 hours**, every ~64 minutes since
   * 2026-10-03, all `HTTP 401 "PASSWORD_EXPIRED"`. An hourly job that cannot possibly succeed, and
   * a WARN line each time that buries every other signal in the log.
   *
   * Retrying is pointless for a reason specific to how this runs: **Cloud Run reads a secret only
   * when an instance starts.** Updating `agency-suremdm-password` changes nothing for a process
   * that is already running — the password in this instance's environment will be the rejected one
   * until a new revision is deployed. So the latch is per-instance and needs no expiry or reset
   * logic: a deploy gives a fresh process, and a fresh process tries again.
   *
   * It deliberately blocks the MANUAL sync too. Someone who has just updated the secret and presses
   * Sync would otherwise get the same 401 with no explanation; this way they are told that a deploy
   * is what applies it.
   */
  private credentialsRejectedAt: Date | null = null;
  private credentialsRejectedWhy = '';

  get credentialsRejected(): boolean { return !!this.credentialsRejectedAt; }
  get credentialsRejectedSince(): Date | null { return this.credentialsRejectedAt; }

  /** What to tell a person — it names the remedy, not just the symptom. */
  get credentialsRejectedMessage(): string {
    if (!this.credentialsRejectedAt) return '';
    return `SureMDM rejected this instance's credentials (${this.credentialsRejectedWhy}). `
      + 'Add a new version of the `agency-suremdm-password` secret and deploy — Cloud Run reads '
      + 'secrets only when an instance starts, so a running instance keeps the rejected password. '
      + 'Syncing is paused until then; nothing is lost and it resumes on the next deploy.';
  }

  private assert() {
    if (!this.connected) throw new ServiceUnavailableException('SureMDM not connected yet — set SUREMDM_BASE_URL + SUREMDM_API_KEY + SUREMDM_USERNAME + SUREMDM_PASSWORD');
    // No network call once the credentials are known to be refused.
    if (this.credentialsRejectedAt) throw new ServiceUnavailableException(this.credentialsRejectedMessage);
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
      /**
       * 401 and 403 mean the credentials were refused, which no amount of retrying fixes. Latch it,
       * say once what a person has to do, and stop calling. Every other status (a 5xx, a timeout, a
       * rate limit) is transient and keeps its old behaviour — a warning, and the next tick retries.
       */
      if (res.status === 401 || res.status === 403) {
        if (!this.credentialsRejectedAt) {
          this.credentialsRejectedAt = new Date();
          this.credentialsRejectedWhy = `HTTP ${res.status} ${t.slice(0, 80)}`.trim();
          // ERROR once, not a warning every hour: this one needs a human, and saying so 24 times a
          // day buried the rest of the log for five days.
          this.logger.error(this.credentialsRejectedMessage);
        }
        throw new ServiceUnavailableException(this.credentialsRejectedMessage);
      }
      this.logger.warn(`SureMDM ${method} ${path} → HTTP ${res.status}: ${t.slice(0, 200)}`);
      throw new ServiceUnavailableException(`SureMDM ${method} ${path} failed: HTTP ${res.status} ${t.slice(0, 120)}`);
    }
    // A call that succeeds proves the credentials are good — clear any latch (belt and braces: the
    // latch blocks requests, so this is only reachable if one was cleared another way).
    this.credentialsRejectedAt = null;
    if (res.status === 204) return { rows: [] } as unknown as T;
    return res.json() as Promise<T>;
  }

  /** GET — used by the call-log endpoint /api/device/calllog. */
  get<T = unknown>(path: string, params: Record<string, string | number> = {}): Promise<T> { return this.req<T>('GET', path, undefined, params); }
  /** POST — /api/device and other action endpoints. */
  post<T = unknown>(path: string, body: Record<string, unknown> = {}): Promise<T> { return this.req<T>('POST', path, body); }
}
