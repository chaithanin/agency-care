import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CatchCron } from '../common/catch-cron';
import { can } from '../common/role-access';
import type { RequestUser } from '../common/current-user.decorator';
import { MetaConnectionService } from '../integrations/meta/meta-connection.service';
import { appSecretProof, graphError } from '../integrations/meta/meta.rules';
import { writesDisabled } from './meta-publish.rules';
import {
  CAPI_STAGES, CAPI_WINDOW_MS, CapiCustomer, StageEvent, capiDisabled, capiEvent, capiEventId, firstPerStage, whyNotSend,
} from './meta-capi.rules';

const MAX_ATTEMPTS = 5;
const BATCH = 500;

/**
 * Conversions API (2026-11-27, Meta phase 5). Every 30 minutes, the CRM stages customers reached in
 * the last 7 days are sent to the enabled dataset - for customers with marketing consent whom Meta
 * brought, hashed. It READS the stages from the records themselves (Lead Ads leads, appointments,
 * office visits, deals), so every way a stage is written is covered, and nothing that writes a stage
 * had to change.
 */
@Injectable()
export class MetaCapiService {
  private readonly logger = new Logger(MetaCapiService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly conn: MetaConnectionService,
  ) {}

  private async dataset() {
    const rows = await this.prisma.metaAsset.findMany({ where: { kind: 'dataset', enabled: true, visible: true }, orderBy: { name: 'asc' } }).catch(() => []);
    return rows[0] ?? null;
  }

  /** Every stage event in the window, from the records. */
  async stageEvents(now = Date.now()): Promise<StageEvent[]> {
    const since = new Date(now - CAPI_WINDOW_MS);
    const [leads, appts, visits, deals] = await Promise.all([
      this.prisma.metaLeadEvent.findMany({
        where: { leadCreatedAt: { gte: since }, customerLeadId: { not: null }, outcome: { in: ['new', 'link_email', 'link_phone', 'possible_duplicate'] } },
        select: { customerLeadId: true, leadCreatedAt: true },
      }),
      this.prisma.appointment.findMany({ where: { leadId: { not: null }, status: { in: ['completed', 'done'] }, apptDate: { gte: since } }, select: { leadId: true, apptDate: true } }),
      this.prisma.officeVisit.findMany({ where: { leadId: { not: null }, visitAt: { gte: since } }, select: { leadId: true, visitAt: true } }),
      this.prisma.booking.findMany({
        where: { leadId: { not: null }, status: { not: 'cancelled' }, OR: [{ createdAt: { gte: since } }, { updatedAt: { gte: since }, status: { in: ['completed', 'sold'] } }] },
        select: { leadId: true, status: true, createdAt: true, updatedAt: true, bookingDate: true, sellingPrice: true },
      }),
    ]);
    const out: StageEvent[] = [];
    for (const l of leads) if (l.customerLeadId && l.leadCreatedAt) out.push({ customerId: l.customerLeadId, stage: 'Lead', at: l.leadCreatedAt });
    for (const a of appts) if (a.leadId) out.push({ customerId: a.leadId, stage: 'Viewing', at: a.apptDate });
    for (const v of visits) if (v.leadId) out.push({ customerId: v.leadId, stage: 'Viewing', at: v.visitAt });
    for (const d of deals) {
      if (!d.leadId) continue;
      if (d.createdAt >= since) out.push({ customerId: d.leadId, stage: 'Reservation', at: d.createdAt });
      if (['completed', 'sold'].includes(d.status)) {
        // the sale date when it is in the window, else when the deal last changed into it
        const at = d.bookingDate && d.bookingDate >= since ? d.bookingDate : d.updatedAt;
        out.push({ customerId: d.leadId, stage: 'Purchase', at, value: d.sellingPrice });
      }
    }
    return firstPerStage(out, now);
  }

  private async customers(ids: string[]): Promise<Map<string, CapiCustomer>> {
    if (!ids.length) return new Map();
    const [rows, leadgen, wa] = await Promise.all([
      this.prisma.customerLead.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, phone: true, mobile: true, marketingConsent: true, onlineChannel: true } }),
      this.prisma.metaLeadEvent.findMany({ where: { customerLeadId: { in: ids } }, select: { customerLeadId: true, leadgenId: true }, orderBy: { leadCreatedAt: 'asc' } }),
      this.prisma.waMessage.findMany({ where: { customerLeadId: { in: ids } }, select: { customerLeadId: true }, distinct: ['customerLeadId'] }),
    ]);
    const lg = new Map<string, string>();
    for (const l of leadgen) if (l.customerLeadId && !lg.has(l.customerLeadId)) lg.set(l.customerLeadId, l.leadgenId);
    const fromWa = new Set(wa.map((w) => w.customerLeadId));
    return new Map(rows.map((r) => [r.id, { ...r, leadgenId: lg.get(r.id) ?? null, fromWhatsApp: fromWa.has(r.id) }]));
  }

  @Cron('7,37 * * * *')
  @CatchCron()
  async scheduled() {
    return this.run(null);
  }

  /** Send what is due. Returns counts, never throws for a Meta refusal (each event records its own). */
  async run(userId: string | null) {
    if (capiDisabled()) return { skipped: 'META_CAPI_DISABLED' };
    if (writesDisabled()) return { skipped: 'META_WRITES_DISABLED' };
    const ds = await this.dataset();
    if (!ds) return { skipped: 'no dataset is enabled on Settings → Meta' };
    const token = await this.conn.systemToken();
    if (!token) return { skipped: 'Meta is not connected' };

    const events = await this.stageEvents();
    const cust = await this.customers([...new Set(events.map((e) => e.customerId))]);
    const ids = events.map((e) => capiEventId(e.customerId, e.stage));
    const done = new Map((await this.prisma.capiEvent.findMany({ where: { eventId: { in: ids } } })).map((r) => [r.eventId, r]));
    const due: { e: StageEvent; c: CapiCustomer }[] = [];
    const reasons: Record<string, number> = {};
    for (const e of events) {
      const prev = done.get(capiEventId(e.customerId, e.stage));
      if (prev && (prev.status === 'sent' || prev.attempts >= MAX_ATTEMPTS)) continue;
      const c = cust.get(e.customerId);
      const why = c ? whyNotSend(c) : 'customer not found';
      if (why) { reasons[why] = (reasons[why] ?? 0) + 1; continue; }
      due.push({ e, c: c! });
    }

    let sent = 0; let failed = 0;
    for (let i = 0; i < due.length; i += BATCH) {
      const part = due.slice(i, i + BATCH);
      const body = new URLSearchParams({ data: JSON.stringify(part.map(({ e, c }) => capiEvent(e, c))) });
      const proof = appSecretProof(token, process.env.META_APP_SECRET);
      if (proof) body.set('appsecret_proof', proof);
      let error: string | null = null;
      try {
        const res = await fetch(`https://graph.facebook.com/${this.conn.version}/${ds.metaId}/events`, {
          method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(60_000),
        });
        const out = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!res.ok || !out || 'error' in out) error = graphError(res.status, out).message;
      } catch (e) { error = `No answer from Meta: ${(e as Error).message}`; }
      for (const { e } of part) {
        const eventId = capiEventId(e.customerId, e.stage);
        const data = { status: error ? 'failed' : 'sent', error, datasetId: ds.metaId, sentAt: error ? null : new Date() };
        await this.prisma.capiEvent.upsert({
          where: { eventId },
          create: { eventId, customerLeadId: e.customerId, stage: e.stage, eventTime: e.at, attempts: 1, ...data },
          update: { attempts: { increment: 1 }, ...data },
        });
      }
      if (error) { failed += part.length; this.logger.warn(`Conversions API batch refused: ${error}`); } else sent += part.length;
    }
    if (userId) this.audit.log(userId, 'create', 'capi_run', ds.metaId, { sent, failed });
    if (sent || failed) this.logger.log(`Conversions API: ${sent} sent, ${failed} failed, ${events.length - due.length} not sent`);
    return { dataset: ds.name, candidates: events.length, sent, failed, notSent: reasons };
  }

  /** For the page: the dataset, what was sent per stage, and the latest events. No customer data. */
  async overview() {
    const ds = await this.dataset();
    const [byStage, recent, consenting] = await Promise.all([
      this.prisma.capiEvent.groupBy({ by: ['stage', 'status'], _count: { _all: true } }),
      this.prisma.capiEvent.findMany({ orderBy: { updatedAt: 'desc' }, take: 30, select: { stage: true, status: true, eventTime: true, sentAt: true, error: true, attempts: true, customerLeadId: true } }),
      this.prisma.customerLead.count({ where: { marketingConsent: true } }),
    ]);
    return {
      dataset: ds ? { id: ds.metaId, name: ds.name } : null,
      disabled: capiDisabled() ? 'META_CAPI_DISABLED' : writesDisabled() ? 'META_WRITES_DISABLED' : null,
      consentingCustomers: consenting,
      stages: CAPI_STAGES.map((s) => ({
        stage: s,
        sent: byStage.find((b) => b.stage === s && b.status === 'sent')?._count._all ?? 0,
        failed: byStage.find((b) => b.stage === s && b.status === 'failed')?._count._all ?? 0,
      })),
      recent,
    };
  }

  async runNow(me: RequestUser) {
    if (!can(me, ['manager', 'super_admin'])) throw new ForbiddenException('A manager sends now');
    return this.run(me.id);
  }
}
