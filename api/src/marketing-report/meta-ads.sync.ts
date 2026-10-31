import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { CatchCron } from '../common/catch-cron';
import { MetaAdsClient, MetaInsightRow } from './meta-ads.client';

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
   * Every hour on the hour, 09:00 to 18:00 Bangkok (owner, 31 Oct 2026: "ทำตอน 9.00-18.00
   * ชั่วโมงละครั้ง"). Ten runs a working day, replacing a single 06:40 run.
   *
   * Once before office hours answered "what did yesterday cost"; hourly answers "what is today
   * costing", which is the question somebody adjusting a campaign at noon actually has. Outside
   * those hours nothing is spent worth re-reading, so the night is left alone.
   *
   * It stays cheap because each run is `accounts x 2 levels x 2 calls` — about a dozen requests an
   * hour at three accounts — and it is an upsert over a re-read window, so a run that overlaps the
   * previous one writes the same rows rather than duplicating them.
   */
  @Cron('0 9-18 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async scheduled() {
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
  async run(days = this.windowDays): Promise<{ accounts: number; rows: number; from: string; to: string; days: number }> {
    const until = bangkokDay(0);
    const since = bangkokDay(-(days - 1));
    let rows = 0;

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
    }

    this.logger.log(
      `Meta ads sync: ${rows} row(s) from ${this.client.accounts.length} account(s), ${since} to ${until}`,
    );
    return { accounts: this.client.accounts.length, rows, from: since, to: until, days };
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
