import { createHmac } from 'crypto';

/**
 * The Meta connection's rules, kept free of Nest and Prisma so they can be tested as plain functions
 * (owner, 2026-11-26: phases 1 and 2 of the Meta Ads Management Center approved together).
 *
 * Phase 1 only READS. Nothing in this folder calls a Meta endpoint that changes anything: the graph
 * client has a `get` and nothing else. A token that happens to carry write permissions is still
 * accepted, because the system user may already hold them for Ads Manager work, but the page says
 * so plainly rather than letting it pass unnoticed.
 */

/** Pinned, not floating: a version that moves on its own changes field meanings without a deploy. */
export const META_GRAPH_VERSION = 'v21.0';

/**
 * How the Marketing Report's client reaches the saved token without importing the connection
 * service (which imports the client's account parser — a cycle that would leave one side undefined
 * at start-up). The meta module provides this token as the connection service.
 */
export const META_CREDENTIALS = 'META_CREDENTIALS';
export interface MetaCredentials {
  credentials(): Promise<{ token: string; accounts: { label: string; id: string }[] } | null>;
}

/** What phase 1 needs. `ads_read` is required; without it the report and campaigns cannot be read. */
export const PHASE1_PERMISSIONS = [
  'ads_read', 'read_insights', 'business_management',
  'pages_show_list', 'pages_read_engagement', 'instagram_basic', 'instagram_manage_insights',
] as const;

/** Added for phase 2 (Lead Ads and WhatsApp into Online Lead). Listed so the page can say what is missing. */
export const PHASE2_PERMISSIONS = [
  'leads_retrieval', 'pages_manage_metadata', 'pages_manage_ads',
  'whatsapp_business_management', 'whatsapp_business_messaging',
] as const;

/** Phase 4 (2026-11-27): create campaigns at Meta, always paused. */
export const PHASE4_PERMISSIONS = ['ads_management'] as const;
/** Social Center official publishing to Pages and Instagram professional accounts (2026-11-27). */
export const SOCIAL_PERMISSIONS = ['pages_manage_posts', 'pages_read_engagement', 'instagram_basic', 'instagram_content_publish'] as const;

export const REQUIRED_PERMISSIONS = ['ads_read'] as const;

/**
 * Permissions that let a token CHANGE something at Meta or speak for the business. Agency Care does
 * not use them in phase 1; the page lists them as a warning when the token carries them.
 * `pages_manage_metadata` and `whatsapp_business_messaging` are here too: they are phase 2's, and
 * they do write (a webhook subscription, a message), so they are named rather than hidden.
 */
export const WRITE_PERMISSIONS = new Set([
  'ads_management', 'pages_manage_ads', 'pages_manage_posts', 'pages_manage_metadata', 'pages_messaging',
  'instagram_content_publish', 'instagram_manage_messages', 'instagram_manage_comments',
  'whatsapp_business_messaging', 'publish_video', 'catalog_management',
]);

export type AssetKind = 'ad_account' | 'page' | 'instagram' | 'whatsapp_business' | 'whatsapp_number' | 'dataset';
export const ASSET_KINDS: readonly AssetKind[] = ['ad_account', 'page', 'instagram', 'whatsapp_business', 'whatsapp_number', 'dataset'];

/**
 * A pasted token, checked for shape before anything is sent anywhere. Meta tokens are long runs of
 * letters and digits; whitespace inside means two things were pasted, a quote means a JSON fragment.
 * The value itself is never echoed back in an error.
 */
export function tokenShapeError(raw: unknown): string | null {
  if (typeof raw !== 'string') return 'Paste the token as text.';
  const t = raw.trim();
  if (!t) return 'The token is empty.';
  if (/\s/.test(t)) return 'The token contains spaces or line breaks — paste only the token.';
  if (/["'{}<>]/.test(t)) return 'That does not look like a token — paste only the token, without quotes.';
  if (t.length < 60) return 'The token is too short — copy the whole token from Business Settings.';
  if (t.length > 1000) return 'The token is too long — paste only the token.';
  return null;
}

/**
 * `appsecret_proof`: an HMAC of the token with the app secret. When `META_APP_SECRET` is set every
 * call carries it, so a token copied off this server is useless without the secret as well — and an
 * app with "Require App Secret" switched on refuses calls without it.
 */
export function appSecretProof(token: string, appSecret: string | undefined): string | null {
  const s = (appSecret ?? '').trim();
  if (!s || !token) return null;
  return createHmac('sha256', s).update(token).digest('hex');
}

/** `/me/permissions` → the granted names, sorted. Declined and expired entries are not granted. */
export function grantedPermissions(body: unknown): string[] {
  const data = (body as { data?: { permission?: unknown; status?: unknown }[] } | null)?.data;
  if (!Array.isArray(data)) return [];
  return [...new Set(
    data.filter((p) => p && p.status === 'granted' && typeof p.permission === 'string').map((p) => p.permission as string),
  )].sort();
}

/** What the page shows about a token's permissions: what phase 1 lacks, and what could write. */
export function classifyPermissions(granted: readonly string[]) {
  const has = new Set(granted);
  return {
    missingRequired: REQUIRED_PERMISSIONS.filter((p) => !has.has(p)),
    missingPhase1: PHASE1_PERMISSIONS.filter((p) => !has.has(p)),
    missingPhase2: PHASE2_PERMISSIONS.filter((p) => !has.has(p)),
    missingPhase4: PHASE4_PERMISSIONS.filter((p) => !has.has(p)),
    missingSocial: SOCIAL_PERMISSIONS.filter((p) => !has.has(p)),
    write: granted.filter((p) => WRITE_PERMISSIONS.has(p)),
  };
}

/** Meta's error envelope → one line, with the code when there is one. Never includes the request URL. */
export function graphError(status: number, body: unknown): { code: number | null; message: string } {
  const e = (body as { error?: { code?: unknown; message?: unknown; error_subcode?: unknown } } | null)?.error;
  const code = typeof e?.code === 'number' ? e.code : null;
  const msg = typeof e?.message === 'string' ? e.message : `HTTP ${status}`;
  return { code, message: code != null ? `${code} ${msg}` : msg };
}

/** 190 = the token is expired, revoked, or the password behind it changed. */
export const isTokenError = (code: number | null) => code === 190;

export interface DiscoveredAsset {
  kind: AssetKind;
  metaId: string;
  name: string;
  parentId: string | null;
  businessId: string | null;
  businessName: string | null;
  currency: string | null;
  status: string | null;
  tasks: string[];
  raw: Record<string, unknown>;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null);

/** Meta's ad account status codes, in words. */
const ACCOUNT_STATUS: Record<number, string> = {
  1: 'active', 2: 'disabled', 3: 'unsettled', 7: 'pending_risk_review', 8: 'pending_settlement',
  9: 'in_grace_period', 100: 'pending_closure', 101: 'closed', 201: 'any_active', 202: 'any_closed',
};

/** `/me/adaccounts` rows → assets. The id is stored WITHOUT `act_`, as the report's config stores it. */
export function adAccountsFrom(rows: Record<string, unknown>[]): DiscoveredAsset[] {
  return rows
    .map((r) => {
      const id = str(r.account_id) ?? (str(r.id) ?? '').replace(/^act_/, '');
      const biz = r.business as { id?: unknown; name?: unknown } | undefined;
      const st = typeof r.account_status === 'number' ? ACCOUNT_STATUS[r.account_status] ?? String(r.account_status) : null;
      return {
        kind: 'ad_account' as const, metaId: id, name: str(r.name) ?? id, parentId: null,
        businessId: str(biz?.id), businessName: str(biz?.name), currency: str(r.currency), status: st, tasks: [],
        raw: { timezone: str(r.timezone_name) },
      };
    })
    .filter((a) => /^\d+$/.test(a.metaId));
}

/**
 * `/me/accounts` rows → Pages, plus the Instagram account linked to each. A Page's access token is
 * never requested (the field list leaves it out), so none can arrive here.
 */
export function pagesFrom(rows: Record<string, unknown>[]): DiscoveredAsset[] {
  const out: DiscoveredAsset[] = [];
  for (const r of rows) {
    const id = str(r.id);
    if (!id || !/^\d+$/.test(id)) continue;
    out.push({
      kind: 'page', metaId: id, name: str(r.name) ?? id, parentId: null, businessId: null, businessName: null,
      currency: null, status: null, tasks: Array.isArray(r.tasks) ? (r.tasks as unknown[]).filter((t): t is string => typeof t === 'string') : [],
      raw: { category: str(r.category) },
    });
    const ig = r.instagram_business_account as { id?: unknown; username?: unknown; name?: unknown } | undefined;
    const igId = str(ig?.id);
    if (igId && /^\d+$/.test(igId)) {
      out.push({
        kind: 'instagram', metaId: igId, name: str(ig?.username) ? `@${str(ig?.username)}` : str(ig?.name) ?? igId,
        parentId: id, businessId: null, businessName: null, currency: null, status: null, tasks: [], raw: {},
      });
    }
  }
  return out;
}

/** `/{business}/owned_whatsapp_business_accounts` rows → WhatsApp Business Accounts. */
/**
 * The businesses to look for WhatsApp accounts in, once each: `/me/businesses` rows and the
 * `business{id,name}` of each ad account (a system user's `/me/businesses` is empty — 27 Nov 2026).
 */
export function businessesFrom(rows: (Record<string, unknown> | null | undefined)[]): { id: string; name: string | null }[] {
  const out = new Map<string, string | null>();
  for (const r of rows) {
    const id = str(r?.id);
    if (!id || !/^\d+$/.test(id)) continue;
    if (!out.has(id) || !out.get(id)) out.set(id, str(r?.name));
  }
  return [...out.entries()].map(([id, name]) => ({ id, name }));
}

export function whatsappAccountsFrom(rows: Record<string, unknown>[], business: { id: string; name: string | null }): DiscoveredAsset[] {
  return rows
    .map((r) => ({
      kind: 'whatsapp_business' as const, metaId: str(r.id) ?? '', name: str(r.name) ?? str(r.id) ?? '', parentId: null,
      businessId: business.id, businessName: business.name, currency: str(r.currency), status: null, tasks: [], raw: {},
    }))
    .filter((a) => /^\d+$/.test(a.metaId));
}

/**
 * `/{waba}/phone_numbers` rows → WhatsApp numbers (phase 2). The number to use is chosen by
 * enabling it on Settings -> Meta; until then no message on any number is taken in.
 */
export function whatsappNumbersFrom(rows: Record<string, unknown>[], waba: { id: string; businessName: string | null }): DiscoveredAsset[] {
  return rows
    .map((r) => ({
      kind: 'whatsapp_number' as const, metaId: str(r.id) ?? '',
      name: [str(r.display_phone_number), str(r.verified_name)].filter(Boolean).join(' \u00b7 ') || (str(r.id) ?? ''),
      parentId: waba.id, businessId: null, businessName: waba.businessName, currency: null,
      status: str(r.quality_rating), tasks: [], raw: { displayPhoneNumber: str(r.display_phone_number), verifiedName: str(r.verified_name) },
    }))
    .filter((a) => /^\d+$/.test(a.metaId));
}

/**
 * A Meta dataset (pixel) an ad account can use (phase 5, 2026-11-27): where the Conversions API sends
 * CRM events. Several ad accounts may share one; it is listed once.
 */
export function datasetsFrom(rows: Record<string, unknown>[], account: { id: string; name: string | null }): DiscoveredAsset[] {
  return rows
    .map((r) => ({
      kind: 'dataset' as const, metaId: str(r.id) ?? '', name: str(r.name) ?? (str(r.id) ?? ''),
      parentId: account.id, businessId: null, businessName: account.name, currency: null, status: null, tasks: [],
      raw: { lastFiredTime: str(r.last_fired_time) },
    }))
    .filter((a) => /^\d+$/.test(a.metaId));
}

/**
 * The label an ad account starts with. The Marketing Report groups by label and its labels were
 * configured in deploy.ps1 (`META_AD_ACCOUNTS`) before this page existed, so an account already
 * listed there keeps that label — and starts enabled, because the owner chose it then.
 */
export function initialAdAccount(id: string, configured: { label: string; id: string }[]) {
  const hit = configured.find((c) => c.id === id);
  return hit ? { label: hit.label, enabled: true } : { label: null, enabled: false };
}

/** A label an administrator types: trimmed, one line, short. Empty means "use Meta's name". */
export function cleanLabel(raw: unknown): string | null {
  if (raw == null) return null;
  if (typeof raw !== 'string') throw new Error('Label must be text');
  const t = raw.replace(/\s+/g, ' ').trim();
  if (t.length > 60) throw new Error('Label is longer than 60 characters');
  // `;` and `=` would break the report's account list, which is written as `Label=id;Label=id`
  if (/[;=,]/.test(t)) throw new Error('Label cannot contain ; = or ,');
  return t || null;
}
