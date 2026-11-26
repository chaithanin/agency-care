import { Inject, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { META_CREDENTIALS, MetaCredentials, appSecretProof } from '../integrations/meta/meta.rules';

/**
 * Meta Marketing API — daily ad figures for the Marketing Report (owner, 2026-10-30: "ต่อ Meta API").
 *
 * ## Inert until it is given a token
 *
 * `META_ADS_TOKEN` and `META_AD_ACCOUNTS` unset means this does nothing at all, which is the state
 * it ships in: the report keeps reading its committed snapshot and the page says so. The same shape
 * as `SureMdmClient` — a connector that costs nothing until somebody connects it.
 *
 *   META_ADS_TOKEN      a long-lived system-user token with `ads_read` on every account below
 *   META_AD_ACCOUNTS    `Label=actId` pairs, comma separated: `Victoria=123,Harmonia=456,GTG=789`
 *   META_API_VERSION    optional; defaults to the version pinned here
 *
 * The account LABELS are ours — they are what the report groups by and what the page's colour and
 * filter chips use — so they are configured beside the ids rather than guessed from Meta's own
 * account names, which people rename.
 *
 * ## The one credential that will expire
 *
 * A system-user token is long-lived, not eternal, and Meta answers an expired one with HTTP 190
 * inside a 400. SureMDM taught this project what happens next: an hourly job that cannot possibly
 * succeed, 120 identical failures in five days, and a warning line each time burying every other
 * signal. So the same latch is used — one clear error, then stop asking until the process restarts.
 */

export interface MetaInsightRow {
  account: string;
  accountId: string;
  level: 'campaign' | 'ad';
  date: string;
  campaignId: string;
  campaign: string;
  adId: string;
  ad: string;
  adset: string;
  status: string;
  resultType: string;
  spend: number;
  impressions: number;
  reach: number;
  clicks: number;
  linkClicks: number;
  results: number;
  leads: number;
}

/** Pinned, not floating: a version that moves on its own changes field meanings without a deploy. */
export const META_API_VERSION = 'v21.0';

export interface MetaAccount { label: string; id: string }

/** `Victoria=act_123,Harmonia=456` → [{label,id}]. The `act_` prefix is optional and stripped. */
export function parseAccounts(raw: string | undefined): MetaAccount[] {
  /*
    Pairs may be separated by `;` as well as `,`.

    `,` alone cannot survive the journey. deploy.ps1 passes every variable in one
    `--set-env-vars $ENV_VARS` string, which gcloud also splits on commas — so a comma inside this
    value ends the variable early and the rest becomes a variable named `Harmonia=154...`. Nothing
    errors: the connector reads one account with a mangled label and the report looks exactly like
    it does when nothing is configured at all.
  */
  return (raw ?? '')
    .split(/[;,]/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [label, id] = part.split('=').map((x) => x.trim());
      return { label, id: (id ?? '').replace(/^act_/, '') };
    })
    .filter((a) => a.label && a.id);
}

/**
 * What a campaign was trying to get, from Meta's `actions` array.
 *
 * The snapshot this replaces carried strings like `actions:leadgen.other` and
 * `video_thruplay_watched_actions`, and the report's `resultBucket()` already folds those into the
 * five groups it talks about. So the same strings are produced here rather than a tidier set of our
 * own: the page, the old data and the new data then mean the same thing, and a report that changes
 * its categories on the day it goes live is a report nobody trusts.
 *
 * `results` is the count for the action type the campaign optimises for. Meta does not return that
 * choice on the insights row, so it is inferred from the actions present, in the order below —
 * which is the order the business cares about. It is the one derived number here, and the page
 * should be read against Ads Manager once before it is trusted.
 */
const RESULT_PRIORITY = [
  'onsite_conversion.lead_grouped',
  'leadgen.other',
  'onsite_conversion.messaging_conversation_started_7d',
  'video_thruplay_watched_actions',
  'post_engagement',
  'link_click',
];

type Action = { action_type?: string; value?: string | number };

export function pickResult(actions: Action[] | undefined): { resultType: string; results: number } {
  const map = new Map<string, number>();
  for (const a of actions ?? []) {
    if (!a.action_type) continue;
    map.set(a.action_type, Number(a.value ?? 0) || 0);
  }
  for (const want of RESULT_PRIORITY) {
    if (map.has(want)) {
      const prefix = want.startsWith('video_') ? '' : 'actions:';
      return { resultType: `${prefix}${want}`, results: map.get(want)! };
    }
  }
  // nothing recognised: say so rather than invent a zero that looks like a measured zero
  return { resultType: map.size ? 'mixed' : 'reach', results: 0 };
}

/** Form leads specifically — counted separately from `results` because the report shows both. */
export function countLeads(actions: Action[] | undefined): number {
  let n = 0;
  for (const a of actions ?? []) {
    if (a.action_type === 'leadgen.other' || a.action_type === 'onsite_conversion.lead_grouped') {
      n += Number(a.value ?? 0) || 0;
    }
  }
  return n;
}

@Injectable()
export class MetaAdsClient {
  private readonly logger = new Logger('MetaAdsClient');

  /**
   * The token an administrator saved on Settings -> Integrations -> Meta (2026-11-26), and the ad
   * accounts enabled there. It wins over the deploy secret when present; with nothing saved, the
   * client reads `META_ADS_TOKEN` and `META_AD_ACCOUNTS` exactly as before. With no ad account
   * enabled on the page, the deploy's account list is used, so saving a token alone switches the
   * report on for the three accounts the owner already chose.
   */
  constructor(@Optional() @Inject(META_CREDENTIALS) private readonly saved?: MetaCredentials) {}
  private stored: { token: string; accounts: MetaAccount[] } | null = null;
  private storedAt = 0;

  /** Re-read the saved token — at most once a minute, unless forced. Never throws. */
  async refresh(force = false): Promise<void> {
    if (!this.saved) return;
    if (!force && Date.now() - this.storedAt < 60_000) return;
    this.stored = await this.saved.credentials().catch(() => null);
    this.storedAt = Date.now();
  }

  get token(): string { return this.stored?.token || process.env.META_ADS_TOKEN || ''; }
  get accounts(): MetaAccount[] {
    return this.stored?.accounts.length ? this.stored.accounts : parseAccounts(process.env.META_AD_ACCOUNTS);
  }
  get source(): 'settings' | 'secret' | 'none' {
    return this.stored?.token ? 'settings' : process.env.META_ADS_TOKEN ? 'secret' : 'none';
  }
  get version(): string { return process.env.META_API_VERSION || META_API_VERSION; }
  get connected(): boolean { return !!this.token && this.accounts.length > 0; }

  /** `&appsecret_proof=` when META_APP_SECRET is set; an app with "Require App Secret" needs it. */
  private get proof(): string {
    const p = appSecretProof(this.token, process.env.META_APP_SECRET);
    return p ? `&appsecret_proof=${p}` : '';
  }

  /**
   * Meta refused this instance's token. Latched for the life of the process, for the same reason
   * SureMDM's is: Cloud Run reads a secret only when an instance starts, so a running process keeps
   * holding the rejected token however many times it tries. A deploy gives a fresh process.
   *
   * The latch belongs to the token it was raised for: a different token saved on the Settings page
   * is tried at once, with no deploy.
   */
  private tokenRejectedWhy = '';
  private rejectedToken = '';
  get tokenRejected(): boolean { return !!this.tokenRejectedWhy && this.rejectedToken === this.token; }
  get rejectionReason(): string { return this.tokenRejected ? this.tokenRejectedWhy : ''; }

  private assertUsable() {
    if (!this.connected) throw new ServiceUnavailableException('Meta Ads is not configured — set META_ADS_TOKEN and META_AD_ACCOUNTS.');
    if (this.tokenRejected) {
      throw new ServiceUnavailableException(
        `Meta rejected this instance's token (${this.tokenRejectedWhy}). Save a new token on `
        + 'Settings -> Integrations -> Meta, which applies at once; or add a new version of the '
        + 'token secret and deploy — Cloud Run reads secrets only when an instance starts, so a '
        + 'running instance keeps the rejected one.',
      );
    }
  }

  /**
   * One account, one level, one date range, one row per day.
   *
   * `time_increment=1` is what makes it daily; without it Meta sums the whole range into one row,
   * which is the same figure spread over nothing and useless for the day-by-day chart.
   */
  async insights(account: MetaAccount, level: 'campaign' | 'ad', since: string, until: string): Promise<MetaInsightRow[]> {
    this.assertUsable();
    const fields = [
      'campaign_id', 'campaign_name', 'spend', 'impressions', 'reach', 'clicks',
      'inline_link_clicks', 'actions', 'date_start',
      ...(level === 'ad' ? ['ad_id', 'ad_name', 'adset_name'] : []),
    ].join(',');

    const out: MetaInsightRow[] = [];
    let url: string | null = `https://graph.facebook.com/${this.version}/act_${account.id}/insights`
      + `?level=${level}&time_increment=1&limit=500&fields=${encodeURIComponent(fields)}`
      + `&time_range=${encodeURIComponent(JSON.stringify({ since, until }))}`
      + `&access_token=${encodeURIComponent(this.token)}${this.proof}`;

    // Meta pages its results; following `paging.next` is the only way to get a full month back
    while (url) {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      const body = (await res.json().catch(() => ({}))) as {
        data?: Record<string, unknown>[];
        paging?: { next?: string };
        error?: { message?: string; code?: number; type?: string };
      };
      if (!res.ok || body.error) {
        const err = body.error;
        const why = `${err?.code ?? res.status} ${err?.message ?? 'request failed'}`;
        // 190 = the token: expired, revoked, or the password behind it changed
        if (err?.code === 190) { this.tokenRejectedWhy = why; this.rejectedToken = this.token; }
        this.logger.error(`Meta insights failed for ${account.label} (${level}): ${why}`);
        throw new ServiceUnavailableException(`Meta refused the request: ${why}`);
      }
      for (const row of body.data ?? []) out.push(this.toRow(account, level, row));
      url = body.paging?.next ?? null;
    }
    return out;
  }

  private toRow(account: MetaAccount, level: 'campaign' | 'ad', r: Record<string, unknown>): MetaInsightRow {
    const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const { resultType, results } = pickResult(r.actions as Action[] | undefined);
    return {
      account: account.label,
      accountId: account.id,
      level,
      date: String(r.date_start ?? ''),
      campaignId: String(r.campaign_id ?? ''),
      campaign: String(r.campaign_name ?? ''),
      adId: level === 'ad' ? String(r.ad_id ?? '') : '',
      ad: level === 'ad' ? String(r.ad_name ?? '') : '',
      adset: level === 'ad' ? String(r.adset_name ?? '') : '',
      // Insights rows carry no delivery status; the sync fills it from the campaign/ad objects.
      status: '',
      resultType,
      spend: num(r.spend),
      impressions: num(r.impressions),
      reach: num(r.reach),
      clicks: num(r.clicks),
      linkClicks: num(r.inline_link_clicks),
      results,
      leads: countLeads(r.actions as Action[] | undefined),
    };
  }

  /**
   * Every campaign, ad set or ad in one account (2026-11-26, Meta Ads Management Center phase 1).
   * GET only, paged, capped at 50 pages of 200 so a misbehaving cursor cannot loop forever. A refused
   * token latches exactly as it does for insights.
   */
  async list(account: MetaAccount, edge: 'campaigns' | 'adsets' | 'ads', fields: string[]): Promise<Record<string, unknown>[]> {
    this.assertUsable();
    const out: Record<string, unknown>[] = [];
    let url: string | null = `https://graph.facebook.com/${this.version}/act_${account.id}/${edge}`
      + `?limit=200&fields=${encodeURIComponent(fields.join(','))}`
      + `&access_token=${encodeURIComponent(this.token)}${this.proof}`;
    for (let page = 0; url && page < 50; page += 1) {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      const body = (await res.json().catch(() => ({}))) as {
        data?: Record<string, unknown>[]; paging?: { next?: string }; error?: { message?: string; code?: number };
      };
      if (!res.ok || body.error) {
        const err = body.error;
        const why = `${err?.code ?? res.status} ${err?.message ?? 'request failed'}`;
        if (err?.code === 190) { this.tokenRejectedWhy = why; this.rejectedToken = this.token; }
        this.logger.error(`Meta ${edge} failed for ${account.label}: ${why}`);
        throw new ServiceUnavailableException(`Meta refused the request: ${why}`);
      }
      out.push(...(body.data ?? []));
      url = body.paging?.next ?? null;
    }
    return out;
  }

  /** Delivery status per campaign or ad — the insights edge does not carry it. */
  async statuses(account: MetaAccount, level: 'campaign' | 'ad'): Promise<Map<string, string>> {
    this.assertUsable();
    const edge = level === 'campaign' ? 'campaigns' : 'ads';
    const url = `https://graph.facebook.com/${this.version}/act_${account.id}/${edge}`
      + `?fields=id,effective_status&limit=500&access_token=${encodeURIComponent(this.token)}${this.proof}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    const body = (await res.json().catch(() => ({}))) as { data?: { id?: string; effective_status?: string }[]; error?: { code?: number; message?: string } };
    if (!res.ok || body.error) {
      // a missing status is cosmetic — the panels group by it, the totals do not — so this one
      // degrades to empty rather than failing the whole sync
      this.logger.warn(`Meta statuses unavailable for ${account.label} (${level}): ${body.error?.message ?? res.status}`);
      return new Map();
    }
    return new Map((body.data ?? []).filter((d) => d.id).map((d) => [d.id!, d.effective_status ?? '']));
  }
}
