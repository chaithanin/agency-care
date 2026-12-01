import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { ProviderFactory } from './providers/provider.factory';
import { Platform, PLATFORMS, AccountAuth } from './providers/social-provider.interface';
import { encryptToken, decryptToken } from './token-crypto';
import { randomBytes } from 'crypto';

// Account connection + OAuth lifecycle. Tokens are encrypted here and NEVER returned to callers.
@Injectable()
export class SocialAccountService {
  private readonly logger = new Logger(SocialAccountService.name);
  constructor(
    private prisma: PrismaService,
    private providers: ProviderFactory,
    private audit: AuditService,
    private realtime: RealtimeGateway,
  ) {}

  private assertPlatform(p: string): Platform {
    if (!PLATFORMS.includes(p as Platform)) throw new BadRequestException(`Unknown platform: ${p}`);
    return p as Platform;
  }

  /** Safe projection — no token columns ever leave the service. */
  private readonly safeSelect = {
    id: true, platform: true, accountRef: true, accountName: true, username: true,
    profileImageUrl: true, status: true, connectedById: true, tokenExpiresAt: true,
    scopes: true, lastSyncAt: true, createdAt: true, updatedAt: true,
  } as const;

  async list(opts: { activeOnly?: boolean } = {}) {
    // only this module's own connections: Social Center manual and Meta accounts are not API connections here
    const where = opts.activeOnly ? { status: 'active', connectionType: 'oauth' } : { connectionType: 'oauth' };
    const rows = await this.prisma.socialAccount.findMany({ where, orderBy: [{ platform: 'asc' }, { createdAt: 'asc' }], select: this.safeSelect });
    // "Connected By" name — resolve user names in one query (no relation defined on the model).
    const ids = [...new Set(rows.map((r) => r.connectedById).filter(Boolean) as string[])];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    const nameById = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({
      ...r,
      mode: this.providers.modeOf(r.platform as Platform),
      tokenStatus: this.tokenStatus(r.tokenExpiresAt),
      connectedByName: r.connectedById ? nameById.get(r.connectedById) ?? null : null,
      canPublish: r.status === 'active',
    }));
  }

  async summary() {
    const rows = await this.prisma.socialAccount.groupBy({ by: ['platform', 'status'], where: { connectionType: 'oauth' }, _count: true });
    const byPlatform: Record<string, number> = { facebook: 0, instagram: 0, tiktok: 0, x: 0 };
    let total = 0;
    for (const r of rows) if (r.status === 'active') { byPlatform[r.platform] = (byPlatform[r.platform] ?? 0) + r._count; total += r._count; }
    return { total, byPlatform, modes: Object.fromEntries(PLATFORMS.map((p) => [p, this.providers.modeOf(p)])) };
  }

  private tokenStatus(exp: Date | null): 'valid' | 'expiring' | 'expired' | 'unknown' {
    if (!exp) return 'unknown';
    const ms = exp.getTime() - Date.now();
    if (ms <= 0) return 'expired';
    if (ms < 3 * 24 * 3600 * 1000) return 'expiring';
    return 'valid';
  }

  /** STEP 1 — build the platform authorize URL and persist CSRF state + PKCE verifier. */
  async startConnect(platformStr: string, userId: string, redirectUri: string) {
    const platform = this.assertPlatform(platformStr);
    const provider = this.providers.get(platform);
    const { url, state, codeVerifier } = provider.buildAuthorizeUrl(redirectUri);
    await this.prisma.socialOauthState.create({
      data: { state, platform, userId, codeVerifier, redirectUri, expiresAt: new Date(Date.now() + 10 * 60 * 1000) },
    });
    return { url };
  }

  /** STEP 2 — validate state, exchange code, encrypt + upsert the account. */
  async completeCallback(platformStr: string, code: string, state: string, redirectUri: string) {
    const platform = this.assertPlatform(platformStr);
    const st = await this.prisma.socialOauthState.findUnique({ where: { state } });
    if (!st || st.platform !== platform) throw new BadRequestException('Invalid OAuth state.');
    if (st.expiresAt.getTime() < Date.now()) throw new BadRequestException('OAuth state expired — please reconnect.');
    await this.prisma.socialOauthState.delete({ where: { state } }).catch(() => {});

    const provider = this.providers.get(platform);
    const result = await provider.exchangeCode(code, st.redirectUri ?? redirectUri, st.codeVerifier ?? undefined);

    const existing = await this.prisma.socialAccount.findFirst({ where: { platform, accountRef: result.accountRef } });
    const data = {
      platform, accountRef: result.accountRef, accountName: result.accountName, username: result.username ?? null,
      profileImageUrl: result.profileImageUrl ?? null, status: 'active', connectedById: st.userId ?? null,
      tokenCipher: encryptToken(result.accessToken),
      refreshCipher: result.refreshToken ? encryptToken(result.refreshToken) : null,
      tokenExpiresAt: result.tokenExpiresAt ?? null, scopes: result.scopes as any, meta: (result.meta ?? {}) as any,
      lastSyncAt: new Date(),
    };
    const saved = existing
      ? await this.prisma.socialAccount.update({ where: { id: existing.id }, data, select: { id: true } })
      : await this.prisma.socialAccount.create({ data, select: { id: true } });

    this.audit.log(st.userId ?? undefined, 'create', 'social_account', saved.id, { platform, accountName: result.accountName }).catch?.(() => {});
    this.realtime.emitChange('social', { id: saved.id });
    return { id: saved.id, platform, accountName: result.accountName };
  }

  /** Decrypt tokens just-in-time for a provider call. Returns null if the account can't act. */
  async buildAuth(accountId: string): Promise<{ platform: Platform; auth: AccountAuth } | null> {
    const a = await this.prisma.socialAccount.findUnique({ where: { id: accountId } });
    if (!a || !a.tokenCipher) return null;
    return {
      platform: a.platform as Platform,
      auth: {
        accountRef: a.accountRef,
        accessToken: decryptToken(a.tokenCipher),
        refreshToken: a.refreshCipher ? decryptToken(a.refreshCipher) : undefined,
        meta: (a.meta as Record<string, unknown>) ?? {},
      },
    };
  }

  async persistRefreshed(accountId: string, accessToken: string, refreshToken?: string, expiresAt?: Date) {
    await this.prisma.socialAccount.update({
      where: { id: accountId },
      data: {
        tokenCipher: encryptToken(accessToken),
        ...(refreshToken ? { refreshCipher: encryptToken(refreshToken) } : {}),
        ...(expiresAt ? { tokenExpiresAt: expiresAt } : {}),
        status: 'active', lastSyncAt: new Date(),
      },
    });
  }

  /** Worker calls this when a publish shows the account can no longer act (token dead). */
  async markStatus(accountId: string, status: 'active' | 'token_expired' | 'reauth_required' | 'error') {
    await this.prisma.socialAccount.update({ where: { id: accountId }, data: { status } }).catch(() => {});
    this.realtime.emitChange('social', { id: accountId });
  }

  async testConnection(id: string, userId?: string) {
    await this.assertOwnConnection(id);
    const built = await this.buildAuth(id);
    if (!built) throw new NotFoundException('Account not found or not connected.');
    const ok = await this.providers.get(built.platform).validateConnection(built.auth).catch(() => false);
    await this.prisma.socialAccount.update({ where: { id }, data: { status: ok ? 'active' : 'reauth_required', lastSyncAt: new Date() } });
    // The test's outcome sets the account's status, so it is a change somebody made. No token.
    if (userId) this.audit.log(userId, 'update', 'social_account', id, { platform: built.platform, note: 'connection tested', changes: ['status'], after: { status: ok ? 'active' : 'reauth_required' } }).catch?.(() => {});
    this.realtime.emitChange('social', { id });
    return { ok };
  }

  async disconnect(id: string, userId?: string) {
    const a = await this.prisma.socialAccount.findUnique({ where: { id }, select: { id: true, platform: true, connectionType: true } });
    // Social Center accounts (manual or Meta) are never disconnected from here (security review, 2026-11-27):
    // any Marketing user could otherwise switch off an account they are not assigned to.
    if (!a || a.connectionType !== 'oauth') throw new NotFoundException('Account not found.');
    // Clear tokens; keep the row for history but mark disconnected.
    await this.prisma.socialAccount.update({ where: { id }, data: { status: 'disconnected', tokenCipher: null, refreshCipher: null } });
    this.audit.log(userId, 'delete', 'social_account', id, { platform: a.platform }).catch?.(() => {});
    this.realtime.emitChange('social', { id });
    return { ok: true };
  }

  private async assertOwnConnection(id: string) {
    const a = await this.prisma.socialAccount.findUnique({ where: { id }, select: { connectionType: true } });
    if (!a || a.connectionType !== 'oauth') throw new NotFoundException('Account not found or not connected.');
  }

  /** Dev/QA helper: seed a mock connected account without a browser round-trip. */
  async seedMock(platformStr: string, userId?: string) {
    const platform = this.assertPlatform(platformStr);
    const provider = this.providers.get(platform);
    const result = await provider.exchangeCode('mock', 'mock');
    const saved = await this.prisma.socialAccount.create({
      data: {
        platform, accountRef: result.accountRef + '_' + randomBytes(3).toString('hex'),
        accountName: result.accountName, username: result.username ?? null,
        connectedById: userId ?? null, status: 'active', tokenCipher: encryptToken(result.accessToken),
        refreshCipher: result.refreshToken ? encryptToken(result.refreshToken) : null,
        tokenExpiresAt: result.tokenExpiresAt ?? null, scopes: result.scopes as any, meta: { mock: true } as any, lastSyncAt: new Date(),
      }, select: { id: true },
    });
    if (userId) this.audit.log(userId, 'create', 'social_account', saved.id, { platform, accountName: result.accountName, mock: true }).catch?.(() => {});
    this.realtime.emitChange('social', { id: saved.id });
    return { id: saved.id, platform, accountName: result.accountName, mock: true };
  }
}
