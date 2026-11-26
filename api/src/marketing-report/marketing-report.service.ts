import { Injectable, Logger } from '@nestjs/common';
import snapshot from './ads-snapshot.json';
import { PrismaService } from '../prisma/prisma.service';
import { MetaAdsClient } from './meta-ads.client';

/**
 * Marketing Report — Meta ad performance, read from a snapshot.
 *
 * ## Where the figures come from, and what that means
 *
 * The owner asked for the GTG Ads Pulse dashboard to appear inside Agency Care and show the same
 * numbers. The figures below were lifted out of that dashboard's published snapshot on
 * **2026-10-27** and committed to this repository. They cover **2026-06-26 to 2026-10-23**.
 *
 * **Nothing in Agency Care refreshes them.** There is no Meta Ads API credential in this project,
 * no sync job, and no import screen: this file is the whole supply chain. So the report is honest
 * about it — every screen that reads it shows the capture date and the last day of data, and says
 * in as many words that it is a snapshot. A dashboard that looks live and is four weeks stale is
 * worse than no dashboard, because somebody will make a decision on it.
 *
 * ## What it would take to make it live
 *
 * One of three things, none of which is a code-only decision:
 *
 *   1. **Meta Marketing API** — a long-lived system-user token per ad account, stored in Secret
 *      Manager, plus a nightly job. The source dashboard refreshes at 06:25 Bangkok; matching that
 *      is the obvious target.
 *   2. **A sheet the marketing team already keeps** — the leads register here is already a copy of
 *      one (`leadsSheetUrl`). Reading it on a schedule is less work than the Meta API and covers
 *      the leads half only.
 *   3. **An upload screen** — somebody drops the same export in by hand.
 *
 * Whichever is chosen, only this service changes. `snapshot()` is the seam: the controller, the
 * page and every aggregate the page computes are written against its shape, not against a file.
 */

export interface AdDayRow {
  account: string;
  campaign: string;
  campaignId: string;
  date: string;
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

/** A row at ad level rather than campaign level — the ad panels group by these. */
export interface AdLevelRow extends AdDayRow {
  adId: string;
  ad: string;
  adset: string;
}

/**
 * One ad's standing facts. The source dashboard also holds a creative preview image; those point
 * into its own asset store and do not resolve from here, so they are deliberately not carried over
 * and the cards show the ad's name instead of a picture.
 */
export interface AdInfo {
  account: string;
  ad: string;
  adset: string;
  campaign: string;
  kind: string;
  resultType: string;
  status: string;
  first: string | null;
  last: string | null;
}

export interface LeadRow {
  date: string;
  platform: string;
  project: string;
  lang: string;
  nat: string;
  type: string;
  status: string;
  closed: string;
  called: string;
  /** 'real' | 'spam' | anything else the register used. Classified by the marketing team, not here. */
  quality: string;
}

export interface MarketingAccount {
  key: string;
  label: string;
  color: string;
}

export interface AdsSnapshot {
  source: string;
  /** 'snapshot' while the committed file is in use, 'meta' once the sync has written rows. */
  live?: boolean;
  /** The day this data was copied in. Shown on the page; see the note above. */
  capturedAt: string;
  currency: string;
  dataFrom: string | null;
  dataThrough: string | null;
  leadsSheetUrl: string;
  accounts: MarketingAccount[];
  campaignDays: AdDayRow[];
  adDays: AdLevelRow[];
  ads: Record<string, AdInfo>;
  leads: LeadRow[];
}

const SNAPSHOT = snapshot as unknown as AdsSnapshot;

@Injectable()
export class MarketingReportService {
  private readonly logger = new Logger(MarketingReportService.name);

  constructor(private prisma: PrismaService, private ads: MetaAdsClient) {}

  /**
   * Live rows if the sync has written any, the committed snapshot otherwise.
   *
   * The fallback is the point: this shipped before the Meta token existed, and a report that goes
   * blank waiting for a credential is worse than one that is openly out of date. `live` says which
   * the reader is looking at, and the page prints it — the same reason the snapshot banner exists.
   *
   * The LEADS half stays the snapshot either way. It comes from the "Report - online leads" sheet
   * the marketing team keeps, not from Meta, so no token can refresh it. Saying the whole page is
   * live the day the ads half is would be the most expensive kind of wrong here.
   */
  private async live(): Promise<AdsSnapshot | null> {
    const rows = await this.prisma.metaAdInsight.findMany({ orderBy: { date: 'asc' } }).catch(() => []);
    if (!rows.length) return null;

    const num = (v: unknown) => Number(v ?? 0) || 0;
    const common = (r: (typeof rows)[number]) => ({
      account: r.account, campaign: r.campaign, campaignId: r.campaignId, date: r.date,
      status: r.status, resultType: r.resultType, spend: num(r.spend), impressions: r.impressions,
      reach: r.reach, clicks: r.clicks, linkClicks: r.linkClicks, results: r.results, leads: r.leads,
    });
    const campaignDays = rows.filter((r) => r.level === 'campaign').map(common);
    const adDays = rows.filter((r) => r.level === 'ad').map((r) => ({
      ...common(r), adId: r.adId, ad: r.ad, adset: r.adset,
    }));
    const dates = campaignDays.map((r) => r.date).sort();

    const ads: AdsSnapshot['ads'] = {};
    for (const r of adDays) {
      const seen = ads[r.adId];
      ads[r.adId] = {
        account: r.account, ad: r.ad, adset: r.adset, campaign: r.campaign,
        kind: '', resultType: r.resultType, status: r.status,
        first: seen?.first && seen.first < r.date ? seen.first : r.date,
        last: seen?.last && seen.last > r.date ? seen.last : r.date,
      };
    }

    return {
      ...SNAPSHOT,
      source: 'Meta Marketing API',
      live: true,
      capturedAt: new Date().toISOString().slice(0, 10),
      dataFrom: dates[0] ?? null,
      dataThrough: dates[dates.length - 1] ?? null,
      campaignDays, adDays, ads,
      // leads are not Meta's — see above
      leads: SNAPSHOT.leads,
    };
  }

  /**
   * The whole snapshot, in one response.
   *
   * It is about 640 KB of JSON and roughly 38 KB over the wire — the application compresses
   * responses (see `main.ts`), and the page filters and aggregates it in the browser exactly as
   * the source dashboard does. Splitting it into one endpoint per panel would mean nine round
   * trips and nine copies of the same filter, for no bandwidth worth having.
   */
  async snapshot(): Promise<AdsSnapshot> {
    return (await this.live()) ?? { ...SNAPSHOT, live: false };
  }

  /** Whether the connector is wired, and what it would do — for the admin status panel. */
  async connection() {
    await this.ads.refresh();
    return {
      source: this.ads.source,
      connected: this.ads.connected,
      accounts: this.ads.accounts.map((a) => a.label),
      tokenRejected: this.ads.tokenRejected,
      reason: this.ads.rejectionReason || null,
    };
  }

  /** What the page header states, without shipping the rows — used by the staleness check. */
  meta() {
    const { source, capturedAt, currency, dataFrom, dataThrough, accounts, leadsSheetUrl } = SNAPSHOT;
    return {
      source, capturedAt, currency, dataFrom, dataThrough, leadsSheetUrl,
      accounts,
      counts: {
        campaignDays: SNAPSHOT.campaignDays.length,
        adDays: SNAPSHOT.adDays.length,
        ads: Object.keys(SNAPSHOT.ads).length,
        leads: SNAPSHOT.leads.length,
      },
      /** Days between the last day of data and today. The page says so when this grows. */
      daysBehind: SNAPSHOT.dataThrough
        ? Math.floor((Date.now() - Date.parse(`${SNAPSHOT.dataThrough}T00:00:00+07:00`)) / 86_400_000)
        : null,
    };
  }
}
