import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { decryptWithKey, encryptWithKey, isKeyConfigured, redact } from '../../social/token-crypto';
import {
  DEFAULT_ACCOUNTS_URL, ZOHO_SCOPES, ZOHO_TEST_MODULES, authorizeUrl, isZohoAccountsUrl, isZohoApiDomain,
  originOf, parseTokenResponse, scopeList,
} from './zoho.rules';

const PROVIDER = 'zoho';
/** OAuth `state` rows live in the table Social already uses; this is their platform name. */
const STATE_PLATFORM = 'zoho-crm';

/**
 * The Zoho CRM connection (owner, 2026-11-26). One account, connected by an administrator who signs
 * in to Zoho on Zoho's own page; Zoho hands the server a refresh token, which is stored encrypted
 * and never leaves the server — no page, log or response carries it.
 *
 * Configuration is three optional secrets (deploy.ps1): the client id and secret of the "Agency
 * Care" client in Zoho API Console, and the key the refresh token is encrypted with. Missing any
 * one, the page says what is missing and nothing can connect.
 *
 * Nothing here imports Zoho data. The only call made with the token is the connection test, which
 * reads the organisation's name and record COUNTS. Importing is a later, separately approved step.
 */
@Injectable()
export class ZohoService {
  private readonly logger = new Logger(ZohoService.name);
  private cached: { token: string; until: number } | null = null;

  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private get clientId() { return (process.env.ZOHO_CLIENT_ID ?? '').trim(); }
  private get clientSecret() { return (process.env.ZOHO_CLIENT_SECRET ?? '').trim(); }
  private get tokenKey() { return process.env.INTEGRATION_TOKEN_KEY; }
  private get accountsUrl() {
    const u = (process.env.ZOHO_ACCOUNTS_URL ?? '').trim() || DEFAULT_ACCOUNTS_URL;
    return isZohoAccountsUrl(u) ? originOf(u) : DEFAULT_ACCOUNTS_URL;
  }

  /** What is set up and what is not — names only, never a value. */
  configuration() {
    const missing: string[] = [];
    if (!this.clientId) missing.push('ZOHO_CLIENT_ID (secret agency-zoho-client-id)');
    if (!this.clientSecret) missing.push('ZOHO_CLIENT_SECRET (secret agency-zoho-client-secret)');
    if (!isKeyConfigured(this.tokenKey)) missing.push('INTEGRATION_TOKEN_KEY (secret agency-integration-token-key)');
    return { configured: missing.length === 0, missing };
  }

  async status() {
    const row = await this.prisma.integrationConnection.findUnique({ where: { provider: PROVIDER } }).catch(() => null);
    return {
      ...this.configuration(),
      scopesRequested: [...ZOHO_SCOPES],
      readOnly: true,
      connection: row && {
        status: row.status,
        orgName: row.accountLabel,
        orgId: row.accountId,
        apiDomain: row.apiDomain,
        scopes: row.scopes,
        connectedAt: row.connectedAt,
        connectedBy: row.connectedById,
        lastCheckedAt: row.lastCheckedAt,
        lastError: row.lastError,
      },
    };
  }

  /** Step 1 — the administrator is sent to Zoho's consent page. */
  async startConnect(userId: string, redirectUri: string) {
    const cfg = this.configuration();
    if (!cfg.configured) throw new ServiceUnavailableException(`Zoho is not configured: ${cfg.missing.join(', ')}`);
    const state = randomBytes(24).toString('hex');
    await this.prisma.socialOauthState.create({
      data: { state, platform: STATE_PLATFORM, userId, redirectUri, expiresAt: new Date(Date.now() + 10 * 60 * 1000) },
    });
    return { url: authorizeUrl(this.accountsUrl, this.clientId, redirectUri, state) };
  }

  /** Step 2 — Zoho comes back with a one-time code; it is exchanged here, server to server. */
  async completeCallback(code: string, state: string, accountsServer: string | undefined, redirectUri: string) {
    const cfg = this.configuration();
    if (!cfg.configured) throw new ServiceUnavailableException('Zoho is not configured');
    const st = await this.prisma.socialOauthState.findUnique({ where: { state } });
    if (!st || st.platform !== STATE_PLATFORM) throw new BadRequestException('Invalid sign-in state — start again from Settings.');
    await this.prisma.socialOauthState.delete({ where: { state } }).catch(() => undefined);
    if (st.expiresAt.getTime() < Date.now()) throw new BadRequestException('The sign-in took too long — start again.');

    // Zoho says which data centre's accounts server issued the code; only a real Zoho host is used
    const accounts = accountsServer && isZohoAccountsUrl(accountsServer) ? originOf(accountsServer) : this.accountsUrl;
    const res = await this.post(`${accounts}/oauth/v2/token`, {
      grant_type: 'authorization_code',
      client_id: this.clientId,
      client_secret: this.clientSecret,
      redirect_uri: st.redirectUri ?? redirectUri,
      code,
    });
    const tok = parseTokenResponse(res.status, res.body);
    if (!tok.ok) throw new BadRequestException(`Zoho refused the sign-in: ${tok.error}`);
    if (!tok.refreshToken) {
      throw new BadRequestException('Zoho did not issue a refresh token. Remove "Agency Care" from Zoho → Connected Apps and connect again.');
    }
    if (!tok.apiDomain || !isZohoApiDomain(tok.apiDomain)) throw new BadRequestException('Zoho returned no usable API host');

    const granted = scopeList((res.body as Record<string, unknown>)?.scope);
    const data = {
      status: 'active',
      accountsUrl: accounts,
      apiDomain: tok.apiDomain,
      scopes: granted.length ? granted : [...ZOHO_SCOPES],
      refreshCipher: encryptWithKey(this.tokenKey, tok.refreshToken),
      connectedById: st.userId ?? null,
      connectedAt: new Date(),
      lastError: null,
    };
    await this.prisma.integrationConnection.upsert({
      where: { provider: PROVIDER },
      create: { provider: PROVIDER, ...data },
      update: data,
    });
    this.cached = tok.accessToken && tok.expiresIn
      ? { token: tok.accessToken, until: Date.now() + (tok.expiresIn - 60) * 1000 }
      : null;
    this.audit.log(st.userId ?? undefined, 'create', 'integration_connection', PROVIDER, { provider: PROVIDER, apiDomain: tok.apiDomain, scopes: data.scopes });
    // name the account straight away; a failure here leaves the connection in place
    await this.test(st.userId ?? undefined).catch(() => undefined);
    return { ok: true };
  }

  /** A short-lived access token from the stored refresh token. Never returned to a caller. */
  private async accessToken(): Promise<{ token: string; apiDomain: string }> {
    const row = await this.prisma.integrationConnection.findUnique({ where: { provider: PROVIDER } });
    if (!row || row.status !== 'active' || !row.refreshCipher) throw new BadRequestException('Zoho is not connected');
    if (!row.apiDomain || !isZohoApiDomain(row.apiDomain)) throw new BadRequestException('The stored Zoho API host is not valid');
    if (this.cached && this.cached.until > Date.now()) return { token: this.cached.token, apiDomain: row.apiDomain };
    const accounts = row.accountsUrl && isZohoAccountsUrl(row.accountsUrl) ? originOf(row.accountsUrl) : this.accountsUrl;
    const res = await this.post(`${accounts}/oauth/v2/token`, {
      grant_type: 'refresh_token',
      client_id: this.clientId,
      client_secret: this.clientSecret,
      refresh_token: decryptWithKey(this.tokenKey, row.refreshCipher),
    });
    const tok = parseTokenResponse(res.status, res.body);
    if (!tok.ok || !tok.accessToken) {
      await this.prisma.integrationConnection.update({ where: { provider: PROVIDER }, data: { lastError: `Token refresh failed: ${tok.error}` } }).catch(() => undefined);
      throw new BadRequestException(`Zoho refused the stored connection (${tok.error}). Connect again.`);
    }
    this.cached = { token: tok.accessToken, until: Date.now() + ((tok.expiresIn ?? 3600) - 60) * 1000 };
    return { token: tok.accessToken, apiDomain: row.apiDomain };
  }

  /**
   * The connection test: the organisation's name and the record count of each main module. Counts
   * only — no record, name, email or phone is read. Proves the token works and sizes an import.
   */
  async test(userId?: string) {
    const { token, apiDomain } = await this.accessToken();
    const get = async (path: string) => {
      const r = await this.fetchTimed(`${apiDomain}${path}`, { headers: { Authorization: `Zoho-oauthtoken ${token}` } });
      return { status: r.status, body: await r.json().catch(() => null) as Record<string, unknown> | null };
    };
    const org = await get('/crm/v2.2/org');
    const o = ((org.body?.org as unknown[]) ?? [])[0] as Record<string, unknown> | undefined;
    const counts: Record<string, number | string> = {};
    for (const m of ZOHO_TEST_MODULES) {
      const r = await get(`/crm/v2.2/${m}/actions/count`);
      counts[m] = r.status === 200 && typeof r.body?.count === 'number' ? r.body.count : `error ${r.status}`;
    }
    const ok = org.status === 200 && !!o;
    await this.prisma.integrationConnection.update({
      where: { provider: PROVIDER },
      data: {
        lastCheckedAt: new Date(),
        lastError: ok ? null : `Organisation read failed (${org.status})`,
        ...(o ? { accountLabel: String(o.company_name ?? ''), accountId: String(o.id ?? '') } : {}),
      },
    });
    if (userId) this.audit.log(userId, 'update', 'integration_connection', PROVIDER, { action: 'test', ok });
    return { ok, orgName: o ? String(o.company_name ?? '') : null, edition: o ? String(o.zia_portal_id ? 'CRM Plus' : (o.type ?? '')) : null, counts };
  }

  /**
   * A read from Zoho's CRM API, for the import (2026-11-26). GET only, a `/crm/` path only, on the
   * connection's own API host; the token is used here and never returned.
   */
  async get(path: string): Promise<{ status: number; body: Record<string, unknown> | null }> {
    if (!/^\/crm\/v\d(\.\d)?\//.test(path)) throw new BadRequestException('Only Zoho CRM API paths are read');
    const { token, apiDomain } = await this.accessToken();
    const r = await this.fetchTimed(`${apiDomain}${path}`, { headers: { Authorization: `Zoho-oauthtoken ${token}` } });
    // 204 = no records
    const body = r.status === 204 ? null : ((await r.json().catch(() => null)) as Record<string, unknown> | null);
    return { status: r.status, body };
  }

  /**
   * A COQL query — Zoho's SELECT language, read-only by nature (COQL has no write statement). Only a
   * `select … from …` is sent. Used for paging by id: Zoho's list API stops at 2,000 records and its
   * page tokens re-served pages (15,560 rows read for 8,433 leads on 26 Nov).
   */
  async coql(selectQuery: string): Promise<{ status: number; body: Record<string, unknown> | null }> {
    if (!/^\s*select\s[\s\S]+\sfrom\s/i.test(selectQuery)) throw new BadRequestException('Only a COQL select is sent');
    const { token, apiDomain } = await this.accessToken();
    const r = await this.fetchTimed(`${apiDomain}/crm/v4/coql`, {
      method: 'POST',
      headers: { Authorization: `Zoho-oauthtoken ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ select_query: selectQuery }),
    });
    const body = r.status === 204 ? null : ((await r.json().catch(() => null)) as Record<string, unknown> | null);
    return { status: r.status, body };
  }

  /** Revoke at Zoho, then forget. A failed revoke still forgets, and says so. */
  async disconnect(userId: string) {
    const row = await this.prisma.integrationConnection.findUnique({ where: { provider: PROVIDER } });
    if (!row) return { ok: true, revoked: false };
    let revoked = false;
    if (row.refreshCipher && isKeyConfigured(this.tokenKey)) {
      const accounts = row.accountsUrl && isZohoAccountsUrl(row.accountsUrl) ? originOf(row.accountsUrl) : this.accountsUrl;
      try {
        const r = await this.post(`${accounts}/oauth/v2/token/revoke`, { token: decryptWithKey(this.tokenKey, row.refreshCipher) });
        revoked = r.status === 200;
      } catch (e) {
        this.logger.warn(`Zoho revoke failed: ${String(redact((e as Error).message))}`);
      }
    }
    await this.prisma.integrationConnection.delete({ where: { provider: PROVIDER } });
    this.cached = null;
    this.audit.log(userId, 'delete', 'integration_connection', PROVIDER, { provider: PROVIDER, revokedAtZoho: revoked });
    return { ok: true, revoked };
  }

  private async post(url: string, form: Record<string, string>) {
    const r = await this.fetchTimed(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }

  private async fetchTimed(url: string, init: RequestInit) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15_000);
    try {
      return await fetch(url, { ...init, signal: ctl.signal });
    } finally {
      clearTimeout(timer);
    }
  }
}
