import { BadRequestException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { decryptWithKey, encryptWithKey, isKeyConfigured } from '../../social/token-crypto';
import { parseAccounts } from '../../marketing-report/meta-ads.client';
import {
  ASSET_KINDS, AssetKind, DiscoveredAsset, META_GRAPH_VERSION, adAccountsFrom, appSecretProof, classifyPermissions,
  cleanLabel, grantedPermissions, graphError, initialAdAccount, isTokenError, pagesFrom, tokenShapeError,
  businessesFrom, whatsappAccountsFrom, whatsappNumbersFrom, datasetsFrom,
} from './meta.rules';
import { minutesToRegainAccess } from './meta-lead-reads.rules';

const PROVIDER = 'meta';
const GRAPH = 'https://graph.facebook.com';

/**
 * The Meta connection (owner, 2026-11-26: phases 1 and 2 approved; the existing app and system user
 * in the GTG marketing 2021 portfolio; Harmonia and Victoria shared in as a partner).
 *
 * An administrator generates a system-user token in Meta Business Settings and pastes it on
 * Settings → Integrations → Meta. It is checked against Meta, encrypted with INTEGRATION_TOKEN_KEY
 * (the key the Zoho token uses) and never returned by any endpoint, log line or audit entry.
 *
 * READ ONLY. The only Meta method this class has is GET. Phase 1 changes nothing at Meta.
 *
 * The token is stored in `integration_connections.refresh_cipher` — the column the Zoho refresh
 * token uses. A system-user token is not a refresh token, but it plays the same part here: the one
 * long-lived credential, encrypted at rest.
 */
@Injectable()
export class MetaConnectionService {
  private readonly logger = new Logger(MetaConnectionService.name);

  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private get tokenKey() { return process.env.INTEGRATION_TOKEN_KEY; }
  private get appSecret() { return process.env.META_APP_SECRET; }
  get version() { return process.env.META_API_VERSION || META_GRAPH_VERSION; }

  configuration() {
    const missing: string[] = [];
    if (!isKeyConfigured(this.tokenKey)) missing.push('INTEGRATION_TOKEN_KEY (secret agency-integration-token-key)');
    return { configured: missing.length === 0, missing, appSecretSet: !!(this.appSecret ?? '').trim(), version: this.version };
  }

  /** One GET against the Graph API. There is deliberately no other verb in this class. */
  private async get(path: string, token: string, params: Record<string, string> = {}) {
    const q = new URLSearchParams(params);
    const proof = appSecretProof(token, this.appSecret);
    if (proof) q.set('appsecret_proof', proof);
    const url = `${GRAPH}/${this.version}${path}${q.toString() ? `?${q}` : ''}`;
    // the token travels in the header, so it never sits in a URL that a proxy or error might print
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const ok = res.ok && !(body && 'error' in body);
    // on a refusal Meta may say in a header how long to stay away
    const waitMinutes = ok ? null : minutesToRegainAccess(res.headers?.get?.('x-business-use-case-usage'));
    return { status: res.status, ok, body, waitMinutes };
  }

  /** Every page of a list edge. Capped, so a misbehaving cursor cannot loop forever; `more` says the cap cut it. */
  private async getAll(path: string, token: string, params: Record<string, string>, maxPages = 20) {
    const rows: Record<string, unknown>[] = [];
    let after: string | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const r = await this.get(path, token, { ...params, ...(after ? { after } : {}) });
      if (!r.ok) return { ok: false as const, rows, more: true, error: { ...graphError(r.status, r.body), waitMinutes: r.waitMinutes } };
      // an answer cut off on the way is not an empty list: what it left out would look as if it were gone
      if (!Array.isArray(r.body?.data)) return { ok: false as const, rows, more: true, error: { code: null, message: 'Meta’s answer could not be read', waitMinutes: null } };
      rows.push(...(r.body.data as Record<string, unknown>[]));
      const paging = r.body?.paging as { cursors?: { after?: string }; next?: string } | undefined;
      after = paging?.next ? paging.cursors?.after : undefined;
      if (!after) break;
    }
    return { ok: true as const, rows, more: !!after, error: null };
  }

  private async row() {
    return this.prisma.integrationConnection.findUnique({ where: { provider: PROVIDER } }).catch(() => null);
  }

  private tokenOf(row: { refreshCipher: string | null } | null): string | null {
    if (!row?.refreshCipher || !isKeyConfigured(this.tokenKey)) return null;
    try { return decryptWithKey(this.tokenKey, row.refreshCipher); } catch { return null; }
  }

  async status() {
    const row = await this.row();
    const envToken = !!(process.env.META_ADS_TOKEN ?? '').trim();
    const perms = row ? classifyPermissions(row.scopes) : null;
    return {
      ...this.configuration(),
      readOnly: true,
      // where the token the report uses comes from: this page first, then the old deploy secret
      source: row?.refreshCipher ? 'settings' : envToken ? 'secret' : 'none',
      connection: row && {
        status: row.status,
        systemUser: row.accountLabel,
        systemUserId: row.accountId,
        permissions: row.scopes,
        missingRequired: perms!.missingRequired,
        missingPhase1: perms!.missingPhase1,
        missingPhase2: perms!.missingPhase2,
        missingPhase4: perms!.missingPhase4,
        missingSocial: perms!.missingSocial,
        writePermissions: perms!.write,
        connectedAt: row.connectedAt,
        connectedBy: row.connectedById,
        lastCheckedAt: row.lastCheckedAt,
        lastError: row.lastError,
      },
    };
  }

  /** Who the token is and what it may do. Throws with Meta's own words when it is refused. */
  private async inspect(token: string) {
    const me = await this.get('/me', token, { fields: 'id,name' });
    if (!me.ok) {
      const e = graphError(me.status, me.body);
      throw new BadRequestException(isTokenError(e.code)
        ? `Meta refused the token (${e.message}). Generate a new one in Business Settings → System users.`
        : `Meta refused the request: ${e.message}`);
    }
    const perms = await this.get('/me/permissions', token);
    const granted = perms.ok ? grantedPermissions(perms.body) : [];
    return {
      id: String(me.body?.id ?? ''),
      name: typeof me.body?.name === 'string' ? (me.body.name as string) : null,
      granted,
      permissionsRead: perms.ok,
    };
  }

  /** An administrator pastes a system-user token. Checked first; stored only if Meta accepts it. */
  async saveToken(userId: string, raw: unknown) {
    const cfg = this.configuration();
    if (!cfg.configured) throw new ServiceUnavailableException(`Meta cannot be connected: ${cfg.missing.join(', ')}`);
    const shape = tokenShapeError(raw);
    if (shape) throw new BadRequestException(shape);
    const token = (raw as string).trim();

    const who = await this.inspect(token);
    if (who.permissionsRead) {
      const { missingRequired } = classifyPermissions(who.granted);
      if (missingRequired.length) {
        throw new BadRequestException(`The token lacks ${missingRequired.join(', ')}. Generate it again with that permission ticked.`);
      }
    }
    const data = {
      status: 'active',
      accountLabel: who.name,
      accountId: who.id,
      scopes: who.granted,
      refreshCipher: encryptWithKey(this.tokenKey, token),
      connectedById: userId,
      connectedAt: new Date(),
      lastCheckedAt: new Date(),
      lastError: who.permissionsRead ? null : 'Meta did not list the token’s permissions; the report will still try to read.',
    };
    await this.prisma.integrationConnection.upsert({
      where: { provider: PROVIDER }, create: { provider: PROVIDER, ...data }, update: data,
    });
    this.audit.log(userId, 'create', 'meta_connection', who.id, { systemUser: who.name, permissions: who.granted });
    const discovery = await this.discover(userId).catch((e) => ({ error: (e as Error).message }));
    return { ok: true, systemUser: who.name, permissions: classifyPermissions(who.granted), discovery };
  }

  /** The read-only check: is the token still accepted, and with which permissions. */
  async test(userId?: string) {
    const row = await this.row();
    const token = this.tokenOf(row);
    if (!row || !token) throw new BadRequestException('Meta is not connected — paste a token first.');
    try {
      const who = await this.inspect(token);
      await this.prisma.integrationConnection.update({
        where: { provider: PROVIDER },
        data: { status: 'active', lastCheckedAt: new Date(), lastError: null, scopes: who.permissionsRead ? who.granted : row.scopes, accountLabel: who.name },
      });
      // Same as Zoho's test (zoho.service.ts): the check sets the connection's status. Never the token.
      if (userId) this.audit.log(userId, 'update', 'meta_connection', undefined, { note: 'connection tested', ok: true, systemUser: who.name });
      return { ok: true, systemUser: who.name, permissions: classifyPermissions(who.permissionsRead ? who.granted : row.scopes) };
    } catch (e) {
      const why = (e as Error).message;
      await this.prisma.integrationConnection.update({
        where: { provider: PROVIDER }, data: { status: 'error', lastCheckedAt: new Date(), lastError: why },
      }).catch(() => undefined);
      if (userId) this.audit.log(userId, 'update', 'meta_connection', undefined, { note: 'connection tested', ok: false });
      throw e;
    }
  }

  /**
   * Read which ad accounts, Pages, Instagram accounts and WhatsApp Business Accounts the system user
   * can see, and record them. Nothing is enabled here except an ad account the report was already
   * configured with; enabling anything else is an administrator's choice on the page.
   */
  async discover(userId: string) {
    const token = this.tokenOf(await this.row());
    if (!token) throw new BadRequestException('Meta is not connected — paste a token first.');
    const found: DiscoveredAsset[] = [];
    const warnings: string[] = [];

    const acts = await this.getAll('/me/adaccounts', token, {
      fields: 'id,account_id,name,currency,timezone_name,account_status,business{id,name}', limit: '200',
    });
    if (acts.ok) found.push(...adAccountsFrom(acts.rows)); else warnings.push(`Ad accounts: ${acts.error.message}`);

    // phase 5: the datasets (pixels) each ad account can use, for the Conversions API
    let datasetsRead = acts.ok;
    for (const acc of acts.ok ? adAccountsFrom(acts.rows) : []) {
      const px = await this.getAll(`/act_${acc.metaId}/adspixels`, token, { fields: 'id,name,last_fired_time', limit: '100' });
      if (px.ok) {
        for (const d of datasetsFrom(px.rows, { id: acc.metaId, name: acc.name })) if (!found.some((f) => f.kind === 'dataset' && f.metaId === d.metaId)) found.push(d);
      } else { datasetsRead = false; warnings.push(`Datasets (${acc.name}): ${px.error.message}`); }
    }

    const pages = await this.getAll('/me/accounts', token, {
      fields: 'id,name,category,tasks,instagram_business_account{id,username,name}', limit: '200',
    });
    if (pages.ok) found.push(...pagesFrom(pages.rows)); else warnings.push(`Pages: ${pages.error.message}`);

    // WhatsApp Business Accounts hang off a business, not off the token. A SYSTEM user's
    // `/me/businesses` comes back EMPTY (found 27 Nov 2026: Pook_GTG could reach the "Global Top
    // Group" account, owned by GTG marketing 2021, and discovery found none and said nothing). So the
    // businesses are also taken from the ad accounts just read, and both the accounts a business owns
    // and the ones shared with it (client) are read.
    const biz = await this.getAll('/me/businesses', token, { fields: 'id,name', limit: '100' });
    if (!biz.ok) warnings.push(`Businesses: ${biz.error.message}`);
    const businesses = businessesFrom([...(biz.ok ? biz.rows : []), ...(acts.ok ? acts.rows.map((r) => r.business as Record<string, unknown>) : [])]);
    let whatsappRead = businesses.length > 0;
    if (!businesses.length) warnings.push('WhatsApp: Meta named no business for this token or its ad accounts, so no WhatsApp account could be looked up');
    for (const b of businesses) {
      for (const edge of ['owned_whatsapp_business_accounts', 'client_whatsapp_business_accounts']) {
        const wa = await this.getAll(`/${b.id}/${edge}`, token, { fields: 'id,name,currency', limit: '100' });
        if (!wa.ok) {
          // a business that shares nothing with others may refuse the client edge; the owned one must work
          if (edge === 'owned_whatsapp_business_accounts') { whatsappRead = false; warnings.push(`WhatsApp (${b.name ?? b.id}): ${wa.error.message}`); }
          continue;
        }
        for (const acc of whatsappAccountsFrom(wa.rows, b)) {
          if (found.some((f) => f.kind === 'whatsapp_business' && f.metaId === acc.metaId)) continue;
          found.push(acc);
          const nums = await this.getAll(`/${acc.metaId}/phone_numbers`, token, { fields: 'id,display_phone_number,verified_name,quality_rating', limit: '100' });
          if (nums.ok) found.push(...whatsappNumbersFrom(nums.rows, { id: acc.metaId, businessName: acc.businessName }));
          else { whatsappRead = false; warnings.push(`WhatsApp numbers (${acc.name}): ${nums.error.message}`); }
        }
      }
    }
    if (whatsappRead && !found.some((f) => f.kind === 'whatsapp_business')) {
      warnings.push(`WhatsApp: none found in ${businesses.map((b) => b.name ?? b.id).join(', ')} — assign the WhatsApp account to the system user in Business Settings`);
    }

    const configured = parseAccounts(process.env.META_AD_ACCOUNTS);
    const now = new Date();
    // only the kinds that were actually read are marked "not visible" when missing — a failed call
    // for Pages must not make every Page look as if it had been removed
    const readKinds = new Set<AssetKind>([
      ...(acts.ok ? ['ad_account' as const] : []),
      ...(datasetsRead ? ['dataset' as const] : []),
      ...(pages.ok ? ['page' as const, 'instagram' as const] : []),
      ...(whatsappRead ? ['whatsapp_business' as const, 'whatsapp_number' as const] : []),
    ]);
    for (const a of found) {
      const existing = await this.prisma.metaAsset.findUnique({ where: { kind_metaId: { kind: a.kind, metaId: a.metaId } } });
      const base = {
        name: a.name, parentId: a.parentId, businessId: a.businessId, businessName: a.businessName,
        currency: a.currency, status: a.status, tasks: a.tasks, raw: a.raw as never, visible: true, lastSeenAt: now,
      };
      if (existing) {
        await this.prisma.metaAsset.update({ where: { id: existing.id }, data: base });
      } else {
        const init = a.kind === 'ad_account' ? initialAdAccount(a.metaId, configured) : { label: null, enabled: false };
        await this.prisma.metaAsset.create({ data: { kind: a.kind, metaId: a.metaId, ...base, ...init } });
      }
    }
    for (const kind of readKinds) {
      const seen = found.filter((a) => a.kind === kind).map((a) => a.metaId);
      await this.prisma.metaAsset.updateMany({ where: { kind, metaId: { notIn: seen }, visible: true }, data: { visible: false } });
    }
    this.audit.log(userId, 'update', 'meta_assets', undefined, { found: found.length, warnings: warnings.length });
    const count = (k: AssetKind) => found.filter((a) => a.kind === k).length;
    return {
      found: Object.fromEntries(ASSET_KINDS.map((k) => [k, count(k)])) as Record<AssetKind, number>,
      warnings,
    };
  }

  async assets() {
    const rows = await this.prisma.metaAsset.findMany({ orderBy: [{ kind: 'asc' }, { name: 'asc' }] }).catch(() => []);
    return rows.map((r) => ({
      id: r.id, kind: r.kind, metaId: r.metaId, name: r.name, label: r.label, parentId: r.parentId,
      businessName: r.businessName, currency: r.currency, status: r.status, tasks: r.tasks,
      enabled: r.enabled, visible: r.visible, lastSeenAt: r.lastSeenAt,
    }));
  }

  async updateAsset(userId: string, id: string, body: { enabled?: unknown; label?: unknown }) {
    const row = await this.prisma.metaAsset.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('No such Meta asset');
    const data: { enabled?: boolean; label?: string | null } = {};
    if (body?.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') throw new BadRequestException('enabled must be true or false');
      if (body.enabled && !row.visible) throw new BadRequestException('The token can no longer see this asset, so it cannot be enabled.');
      data.enabled = body.enabled;
    }
    if (body?.label !== undefined) {
      try { data.label = cleanLabel(body.label); } catch (e) { throw new BadRequestException((e as Error).message); }
    }
    if (!Object.keys(data).length) throw new BadRequestException('Nothing to change');
    const out = await this.prisma.metaAsset.update({ where: { id }, data });
    this.audit.log(userId, 'update', 'meta_asset', id, { kind: row.kind, metaId: row.metaId, ...data });
    return { id: out.id, enabled: out.enabled, label: out.label };
  }

  /** Forget the token. The asset list stays, so reconnecting keeps each asset's choices. */
  async disconnect(userId: string) {
    await this.prisma.integrationConnection.deleteMany({ where: { provider: PROVIDER } });
    this.audit.log(userId, 'delete', 'meta_connection', undefined, {});
    return { ok: true };
  }

  /** The saved token, for the Lead Ads intake on this server. Never sent to a browser. */
  async systemToken(): Promise<string | null> {
    const row = await this.row();
    return row && row.status !== 'disabled' ? this.tokenOf(row) : null;
  }

  /** The permissions the saved token had when it was last checked (Test or save). */
  async grantedScopes(): Promise<string[]> {
    const row = await this.row();
    return row?.scopes ?? [];
  }

  /** One GET, with whichever token the caller holds (the system user's, or a Page's obtained by it). */
  async read(token: string, path: string, params: Record<string, string> = {}) {
    const r = await this.get(path, token, params);
    return r.ok ? { ok: true as const, body: r.body ?? {} } : { ok: false as const, error: graphError(r.status, r.body) };
  }

  /** Every page of a list edge, with whichever token the caller holds. */
  async readAll(token: string, path: string, params: Record<string, string>, maxPages?: number) {
    return this.getAll(path, token, params, maxPages);
  }

  /**
   * What the Marketing Report's client uses: the saved token, and the enabled ad accounts under
   * their labels. Null when nothing is saved here, so the client falls back to the deploy secret.
   */
  async credentials(): Promise<{ token: string; accounts: { label: string; id: string }[] } | null> {
    const row = await this.row();
    if (!row || row.status === 'disabled') return null;
    const token = this.tokenOf(row);
    if (!token) return null;
    const acts = await this.prisma.metaAsset.findMany({ where: { kind: 'ad_account', enabled: true, visible: true } }).catch(() => []);
    return { token, accounts: acts.map((a) => ({ label: a.label || a.name, id: a.metaId })) };
  }
}
