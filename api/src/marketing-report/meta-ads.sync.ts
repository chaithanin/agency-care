import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { CatchCron } from '../common/catch-cron';
import { MetaAccount, MetaAdsClient, MetaInsightRow } from './meta-ads.client';
import { CATALOG_FIELDS, EDGE, ObjectLevel, ObjectRow, toObjectRow } from './meta-catalog.rules';

/**
 * Pulling the Marketing Report's figures from Meta (owner, 2026-10-30: "ต่อ Meta API").
 *
 * ## Inert until somebody connects it
 *
 * No token, no accounts, nothing happens — and the report keeps showing its committed snapshot,
 * which is why this can ship before the credential exists. The log says which of the three states
 * it is in on every run, because "nothing happened" and "nothing was supposed to happen" and
 * "something broke quietly" are the three things a silent job cannot tell apart.
 *
 * ## Why it re-reads a window instead of only yesterday
 *
 * Meta restates recent days: attributed conversions arrive late, and spend is adjusted. A job that
 * writes each day once and never looks back ends up with a report that disagrees with Ads Manager
 * about last Tuesday and never corrects itself. So every run re-reads the last `META_SYNC_DAYS`
 * days (default 14) and upserts, which costs a few more API calls and keeps the two in step.
 */
@Injectable()
export class MetaAdsSync {
  private readonly logger = new Logger(MetaAdsSync.name);

  constructor(private prisma: PrismaService, private client: MetaAdsClient) {}

  private get windowDays(): number {
    const n = Number(process.env.META_SYNC_DAYS);
    return Number.isFinite(n) && n >= 1 && n <= 90 ? Math.floor(n) : 14;
  }

  /**
   * 08:00, 12:00 and 15:00 Bangkok (owner, 4 Nov 2026: "update ข้อมูล 8.00 /12.00/15.00").
   *
   * It was hourly 09:00–18:00 (owner, 31 Oct), and before that a single 06:40 run. Three fixed
   * times are the shape of a working day rather than a polling loop: before it starts, at the
   * midday checkpoint, and in time to act on the afternoon. Seven fewer calls a day against the
   * Meta API for the same three answers anyone was actually reading.
   *
   * It stays cheap because each run is `accounts x 2 levels x 2 calls` — about a dozen requests at
   * three accounts — and it is an upsert over a re-read window, so a run that overlaps the previous
   * one writes the same rows rather than duplicating them.
   *
   * NONE OF THIS RUNS TODAY. `META_ADS_TOKEN` has no value: the secret `agency-meta-ads-token`
   * exists with no enabled version and is not attached to the service, so `client.connected` is
   * false and every run returns on the next line. The page says so, and the Refresh button on it
   * says so too. Changing the hours does not change that — the token does.
   */
  @Cron('0 8,12,15 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async scheduled() {
    await this.client.refresh(true);
    if (!this.client.connected) {
      this.logger.log('Meta ads sync: not configured — set META_ADS_TOKEN and META_AD_ACCOUNTS. The report is showing its snapshot.');
      return;
    }
    if (this.client.tokenRejected) {
      this.logger.warn(`Meta ads sync: skipped — ${this.client.rejectionReason}. A deploy applies a new token.`);
      return;
    }
    await this.run().catch((e) => this.logger.warn(`Meta ads sync failed: ${(e as Error).message}`));
  }

  /** Returns what happened, so a person who pressed Sync is told rather than left guessing. */
  async run(days = this.windowDays): Promise<{ accounts: number; rows: number; objects: number; from: string; to: string; days: number }> {
    await this.client.refresh(true);
    const until = bangkokDay(0);
    const since = bangkokDay(-(days - 1));
    let rows = 0;
    let objects = 0;

    for (const account of this.client.accounts) {
      for (const level of ['campaign', 'ad'] as const) {
        const [insights, statuses] = await Promise.all([
          this.client.insights(account, level, since, until),
          this.client.statuses(account, level),
        ]);
        const withStatus = insights.map((r) => ({
          ...r,
          status: statuses.get(level === 'campaign' ? r.campaignId : r.adId) ?? '',
        }));
        await this.upsert(withStatus);
        rows += withStatus.length;
      }
      // campaigns, ad sets and ads (2026-11-26): a failure here never costs the report its figures
      objects += await this.catalog(account).catch((e) => {
        this.logger.warn(`Meta ads sync: campaigns, ad sets and ads not read for ${account.label} — ${(e as Error).message}`);
        return 0;
      });
    }

    this.logger.log(
      `Meta ads sync: ${rows} row(s) from ${this.client.accounts.length} account(s), ${since} to ${until} (token from ${this.client.source})`,
    );
    this.logger.log(`Meta ads sync: ${objects} campaign(s), ad set(s) and ad(s) mirrored`);
    return { accounts: this.client.accounts.length, rows, objects, from: since, to: until, days };
  }

  /**
   * Campaigns, ad sets and ads for one account, into `meta_ad_objects` (Meta Ads Management Center
   * phase 1). Read from Meta and written here only — nothing goes back. Upserted on (level, meta id),
   * so a re-run rewrites the same rows; `syncedAt` says when each was last returned by Meta.
   */
  private async catalog(account: MetaAccount): Promise<number> {
    let n = 0;
    for (const level of ['campaign', 'adset', 'ad'] as ObjectLevel[]) {
      const raw = await this.client.list(account, EDGE[level], CATALOG_FIELDS[level]);
      const rows = raw.map((r) => toObjectRow(level, account, r)).filter((r): r is ObjectRow => !!r);
      for (let i = 0; i < rows.length; i += 50) {
        const now = new Date();
        await this.prisma.$transaction(rows.slice(i, i + 50).map((r) => {
          const data = { ...r, creative: (r.creative ?? undefined) as never, syncedAt: now };
          return this.prisma.metaAdObject.upsert({
            where: { level_metaId: { level: r.level, metaId: r.metaId } }, create: data, update: data,
          });
        }));
      }
      n += rows.length;
    }
    return n;
  }

  /**
   * Upsert on the natural key, one row at a time inside a transaction per batch.
   *
   * Not `createMany` + delete: re-reading a window and deleting first would leave the table empty
   * for the length of the write, and the report reads this table. A day Meta no longer returns
   * simply keeps its last known figures, which is the honest outcome — it means Meta stopped
   * reporting it, not that nothing was spent.
   */
  private async upsert(rows: MetaInsightRow[]) {
    const BATCH = 50;
    for (let i = 0; i < rows.length; i += BATCH) {
      const slice = rows.slice(i, i + BATCH);
      await this.prisma.$transaction(
        slice.map((r) => this.prisma.metaAdInsight.upsert({
          where: { meta_insight_row: { level: r.level, accountId: r.accountId, date: r.date, campaignId: r.campaignId, adId: r.adId } },
          create: r,
          update: r,
        })),
      ).catch((e) => this.logger.warn(`Meta ads sync: a batch did not write — ${(e as Error).message}`));
    }
  }
}

/** A date `n` days from today in Bangkok, as YYYY-MM-DD. */
function bangkokDay(offset: number): string {
  const now = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
