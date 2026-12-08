import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CRON_LEASE_TABLE } from '../common/cron-lock';
import { respondIoHidden } from '../common/feature-flags';
import { ReadTally } from '../common/partial-read';
import type { RequestUser } from '../common/current-user.decorator';
import { RunDetail, SYNC_EVERY_MINUTES, syncDisabled } from '../respondio/respondio-sync.rules';
import { OnlineSaleService } from './online-sale.service';
import { importPileIds } from './contact-kind';
import { leadSql } from './lead-or-message.rules';
import { ONLINE_SQL, onlineOriginOf, utc } from './online-queue.rules';
import { Brought, FormEvents, MetaInput, SourceFreshness, leadAdsFreshness, respondIoFreshness, whatsappFreshness, zohoFreshness } from './source-freshness.rules';

const WEEK_MS = 7 * 86_400_000;
/** The lease row of MetaLeadsService.scheduled: when Meta's forms were last read. */
const META_READ_JOB = 'MetaLeadsService.scheduled';

interface ConnectionRow {
  provider: string; connected: boolean; status: string; last_error: string | null; sync_enabled: boolean; last_sync_at: Date | null; last_sync_result: unknown;
}

/**
 * "Where the leads come from" (2026-12-08): for every source, when it was last read, when something
 * last came, how many records it brought in seven days, and what is wrong. Read from the tables the
 * syncs already keep. A connection's token is never read, only whether there is one.
 */
@Injectable()
export class OnlineSourcesService {
  private readonly logger = new Logger(OnlineSourcesService.name);

  constructor(private readonly prisma: PrismaService, private readonly online: OnlineSaleService) {}

  async sources(user: RequestUser): Promise<{ sources: SourceFreshness[]; incomplete: boolean; missing: string[] }> {
    await this.online.viewer(user);
    const now = new Date();
    const since = new Date(now.getTime() - WEEK_MS);
    const showRespondIo = !respondIoHidden();
    // whether a source is connected decides every line, so this one read may not fail quietly
    const rows = await this.prisma.$queryRawUnsafe<ConnectionRow[]>(
      `SELECT "provider", ("refresh_cipher" IS NOT NULL) AS connected, "status", "last_error", "sync_enabled", "last_sync_at", "last_sync_result"
         FROM "integration_connections" WHERE "provider" IN ('zoho', 'meta')`,
    );
    const zoho = rows.find((r) => r.provider === 'zoho');
    const meta = rows.find((r) => r.provider === 'meta');

    const reads = new ReadTally(this.logger, 'Online sources');
    const brought = await reads.of('what each source brought', this.brought(since, showRespondIo), null);
    const by = (key: string): Brought | null => brought && (brought.get(key) ?? { leads: 0, messages: 0, lastAt: null });
    const assets = await reads.of('Pages and WhatsApp numbers', this.prisma.metaAsset.findMany({
      where: { kind: { in: ['page', 'whatsapp_number'] }, enabled: true, visible: true }, select: { kind: true },
    }), null);
    const lease = await reads.of('when the forms were last read', this.prisma.$queryRawUnsafe<{ ran_at: Date | null }[]>(`SELECT "ran_at" FROM "${CRON_LEASE_TABLE}" WHERE "job" = $1`, META_READ_JOB), null);
    const forms = await reads.of('the Lead Ads forms', this.forms(since), null);
    const wa = await reads.of('WhatsApp messages', this.whatsapp(since), null);

    const m: MetaInput = {
      connected: !!meta?.connected, status: meta?.status ?? null, lastError: meta?.last_error ?? null, disabledOnServer: process.env.META_LEADS_DISABLED === 'true',
      // not read is not "none switched on"
      pages: assets ? assets.filter((a) => a.kind === 'page').length : null, checkedAt: lease?.[0]?.ran_at ?? null, checkedKnown: lease !== null,
    };
    const sources: SourceFreshness[] = [
      zohoFreshness({
        connected: !!zoho?.connected, status: zoho?.status ?? null, lastError: zoho?.last_error ?? null, syncEnabled: !!zoho?.sync_enabled,
        disabledOnServer: process.env.ZOHO_SYNC_DISABLED === 'true', lastSyncAt: zoho?.last_sync_at ?? null, result: (zoho?.last_sync_result ?? null) as never,
      }, by('zoho'), now),
      leadAdsFreshness('facebook', m, forms && (forms.get('facebook') ?? NO_FORMS), by('fb_lead_ads'), now),
      leadAdsFreshness('instagram', m, forms && (forms.get('instagram') ?? NO_FORMS), by('ig_lead_ads'), now),
      whatsappFreshness({ ...m, numbers: assets ? assets.filter((a) => a.kind === 'whatsapp_number').length : null }, wa?.lastAt ?? null, wa?.n ?? null, by('whatsapp')),
    ];
    if (showRespondIo) sources.push(await this.respondIo(since, by('respondio'), now, reads));
    return { sources, ...reads.status };
  }

  /**
   * New online records of the last seven days by where they came from, and the newest of all time. One read
   * of the table. From respond.io: who first wrote in those days, not the older people a first read brings.
   */
  private async brought(since: Date, showRespondIo: boolean): Promise<Map<string, Brought>> {
    const pile = await importPileIds(this.prisma);
    const rows = await this.prisma.$queryRawUnsafe<{ data_source: string | null; online_channel: string | null; leads: number; messages: number; last_at: Date }[]>(
      `SELECT q."data_source", q."online_channel", count(*) FILTER (WHERE q.is_lead)::int AS leads, count(*) FILTER (WHERE NOT q.is_lead)::int AS messages, max(q."created_at") AS last_at
         FROM (SELECT l."data_source", l."online_channel", l."created_at", CASE WHEN l."created_at" >= ${utc('$1::timestamptz')} THEN ${leadSql('$2')} END AS is_lead
                 FROM "customer_leads" l WHERE ${ONLINE_SQL}) q
        GROUP BY q."data_source", q."online_channel"`, since, pile,
    );
    const out = new Map<string, Brought>();
    for (const r of rows) {
      const key = onlineOriginOf(r.data_source, r.online_channel, showRespondIo);
      const b = out.get(key) ?? { leads: 0, messages: 0, lastAt: null };
      const lastAt = !b.lastAt || r.last_at > b.lastAt ? r.last_at : b.lastAt;
      out.set(key, { leads: b.leads + r.leads, messages: b.messages + r.messages, lastAt });
    }
    return out;
  }

  private async forms(since: Date): Promise<Map<string, FormEvents>> {
    const rows = await this.prisma.$queryRawUnsafe<{ platform: string; last_at: Date | null; failed: number; error: string | null }[]>(
      `SELECT CASE WHEN e."platform" = 'instagram' THEN 'instagram' ELSE 'facebook' END AS platform,
              max(COALESCE(e."lead_created_at", e."created_at")) AS last_at,
              count(*) FILTER (WHERE e."outcome" = 'error' AND e."created_at" >= $1::timestamptz)::int AS failed,
              (array_agg(e."error" ORDER BY e."created_at" DESC) FILTER (WHERE e."outcome" = 'error' AND e."created_at" >= $1::timestamptz))[1] AS error
         FROM "meta_lead_events" e GROUP BY 1`, since,
    );
    return new Map(rows.map((r) => [r.platform, { lastAt: r.last_at, failed7: r.failed, lastError: r.error }]));
  }

  private async whatsapp(since: Date): Promise<{ lastAt: Date | null; n: number }> {
    const last = await this.prisma.waMessage.findFirst({ where: { direction: 'in' }, orderBy: { sentAt: 'desc' }, select: { sentAt: true } });
    return { lastAt: last?.sentAt ?? null, n: await this.prisma.waMessage.count({ where: { direction: 'in', sentAt: { gte: since } } }) };
  }

  private async respondIo(since: Date, b: Brought | null, now: Date, reads: ReadTally): Promise<SourceFreshness> {
    const run = await reads.of('the last respond.io sync', this.prisma.respondIoSyncRun.findFirst({ orderBy: { startedAt: 'desc' } }), undefined);
    const last = await reads.of('respond.io messages', this.prisma.respondIoMessage.findFirst({ where: { traffic: 'incoming', sentAt: { not: null } }, orderBy: { sentAt: 'desc' }, select: { sentAt: true } }), null);
    const messages7 = await reads.of('respond.io messages', this.prisma.respondIoMessage.count({ where: { sentAt: { gte: since } } }), null);
    const unread = await reads.of('respond.io history', this.prisma.respondIoContact.count({ where: { messagesThrough: null } }), null);
    const d = run?.detail as Partial<RunDetail> | null | undefined;
    return respondIoFreshness({
      configured: !!process.env.RESPONDIO_API_TOKEN, disabledOnServer: syncDisabled(),
      lastRun: run === undefined ? undefined : run && { startedAt: run.startedAt, finishedAt: run.finishedAt, ok: run.ok, error: run.error, contacts: run.fetched, messages: d?.messages ?? 0 },
      lastMessageAt: last?.sentAt ?? null, messages7, unread, everyMinutes: SYNC_EVERY_MINUTES,
    }, b, now);
  }
}

const NO_FORMS: FormEvents = { lastAt: null, failed7: 0, lastError: null };
