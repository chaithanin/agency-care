import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BUSINESS_TIME_ZONE, businessDayStart } from '../common/day-range';
import { MERGED_STAGE } from '../common/report-status-stage';
import { STAGE_TO_BUCKET } from '../common/report-status-stage';
import {
  CHANNEL_CATALOGUE, CHANNEL_LABEL, SLA_BUCKETS, avg,
} from './omnichannel.constants';
import { kindOfSource } from '../respondio/respondio-channel.rules';
import { isCustomerStage } from '../respondio/respondio.constants';

export interface OmniRange { from: string; to: string; channel?: string }

/**
 * Lead Journey 7 ขั้น — ใช้ STAGE_TO_BUCKET ของเดิม (api/src/common/report-status-stage.ts)
 * ไม่สร้างนิยาม stage ชุดใหม่ซ้อน ไม่งั้นหน้านี้กับ Lead Status Report จะค่อย ๆ ไม่ตรงกัน
 */
const JOURNEY: { key: string; label: string }[] = [
  { key: 'open', label: 'Open' },
  { key: 'followUp1', label: '1st Follow Up' },
  { key: 'followUp2', label: '2nd Follow Up' },
  { key: 'followUp3', label: '3rd Follow Up' },
  { key: 'holding', label: 'Holding' },
  { key: 'reservation', label: 'Reservation' },
  { key: 'closedDeals', label: 'Closed Deal' },
];

const day = (d: Date) => d.toISOString().slice(0, 10);

@Injectable()
export class OmnichannelService {
  constructor(private prisma: PrismaService) {}

  /**
   * หน้านี้เป็นข้อมูลภาพรวมทั้งบริษัท จำกัดเฉพาะ Admin กับ Manager
   * Seller เปิดได้แต่เห็นเฉพาะแถวของตัวเองใน Team Performance
   *
   * ตัดสินจาก user.role (สิทธิ์ถาวรที่ @Roles ใช้) ไม่ใช่ activeRole ซึ่งเป็น role
   * ที่สลับอยู่สำหรับ scope ข้อมูล — admin หลายคนมี activeRole=sales
   * ดูเหตุผลเต็มใน api/src/agency-onboarding/onboarding-permissions.ts
   */
  private scopeOf(role?: string): 'full' | 'own' {
    if (role === 'super_admin' || role === 'admin' || role === 'manager') return 'full';
    return 'own';
  }

  assertCanRead(role?: string) {
    // ไม่มี role ที่ถูกบล็อกทั้งหน้า — Seller เห็นได้เฉพาะแถวตัวเอง (ดู team())
    if (!role) throw new ForbiddenException('Sign in required');
  }

  // ── meta: ข้อมูล ณ เวลาไหน ซิงก์ล่าสุดเมื่อไร ──────────────────
  /**
   * ทุกตัวเลขต้องบอกเวลาที่ซิงก์ล่าสุด และถ้าซิงก์ล่าสุดพัง ต้องโชว์ข้อมูลเก่า
   * พร้อมป้ายเตือน ห้ามแสดงศูนย์ — ศูนย์ที่ไม่ใช่ศูนย์จริงทำให้ตัดสินใจผิด
   */
  async meta() {
    const [lastRun, lastOk, computed, msgTimes, lineContacts] = await Promise.all([
      this.prisma.respondIoSyncRun.findFirst({ orderBy: { startedAt: 'desc' } }),
      this.prisma.respondIoSyncRun.findFirst({ where: { ok: true }, orderBy: { startedAt: 'desc' } }),
      this.prisma.$queryRawUnsafe<{ computed_at: Date | null }[]>(
        `SELECT max("computed_at") computed_at FROM "omnichannel_daily_stats"`).catch(() => []),
      this.prisma.$queryRawUnsafe<{ total: number; dated: number }[]>(
        `SELECT count(*)::int total, count(sent_at)::int dated FROM "respondio_messages"`).catch(() => []),
      this.prisma.$queryRawUnsafe<{ n: number }[]>(
        `SELECT count(*)::int n FROM "line_contacts"`).catch(() => [{ n: -1 }]),
    ]);

    const t = msgTimes[0] ?? { total: 0, dated: 0 };
    return {
      lastSyncAt: lastRun?.startedAt ?? null,
      lastSyncOk: lastRun?.ok ?? null,
      lastGoodSyncAt: lastOk?.startedAt ?? null,
      syncError: lastRun && !lastRun.ok ? lastRun.error ?? 'Last sync failed' : null,
      computedAt: computed[0]?.computed_at ?? null,
      messages: t.total,
      messagesWithTime: t.dated,
      /** -1 = ตารางยังไม่มี (ยังไม่ได้ deploy โมดูล LINE Contacts) · 0 = มีแต่ยังว่าง */
      lineContacts: lineContacts[0]?.n ?? -1,
    };
  }

  // ── KPI แถวแรก — ห้ามเกิน 8 ตัว และห้ามเป็น metric เชิงเทคนิค ──
  async overview(r: OmniRange) {
    const [stats, leads, reservations, closed, activeConv] = await Promise.all([
      this.sumStats(r),
      this.prisma.customerLead.count({ where: { createdAt: periodInstants(r) } }),
      this.prisma.booking.count({
        // Reservation is now the merged stage + sub status (old un-remapped rows still match too)
        where: {
          createdAt: periodInstants(r),
          OR: [{ status: MERGED_STAGE, subStatus: 'reservation' }, { status: 'reserve' }],
        },
      }),
      this.prisma.booking.count({
        where: { createdAt: periodInstants(r), status: 'completed' },
      }),
      this.prisma.respondIoContact.count({ where: { status: 'open' } }),
    ]);

    const firstAvg = avg(stats.firstResponseSumSec, stats.firstResponseCount);
    const answered = stats.within5min + stats.within15min; // within15 นับรวม within5 อยู่แล้วในนิยาม SQL
    return {
      kpis: [
        { key: 'newContacts', label: 'New Contacts', value: stats.newContacts },
        { key: 'activeConversations', label: 'Active Conversations', value: activeConv },
        { key: 'conversationsOpened', label: 'Conversations Started', value: stats.conversationsOpened },
        { key: 'newLeads', label: 'New Leads', value: leads },
        { key: 'avgFirstResponse', label: 'Avg. First Response', value: firstAvg, unit: 'seconds' },
        { key: 'within15', label: 'Answered in 15 min', value: pct(stats.within15min, stats.firstResponseCount), unit: '%' },
        { key: 'awaiting', label: 'Waiting for a Reply', value: stats.awaitingReply, tone: stats.awaitingReply > 0 ? 'warning' : 'good' },
        { key: 'reservations', label: 'Reservations', value: reservations },
      ],
      closed,
      answered,
    };
  }

  /** รวมแถวสรุปในช่วงที่เลือก — ผลรวม/จำนวน รวมข้ามวันแล้วยังถูก */
  private async sumStats(r: OmniRange) {
    const rows = await this.prisma.$queryRawUnsafe<Record<string, number>[]>(`
      SELECT coalesce(sum(new_contacts),0)::int              new_contacts,
             coalesce(sum(conversations_opened),0)::int      conversations_opened,
             coalesce(sum(first_response_sum_sec),0)::int    first_response_sum_sec,
             coalesce(sum(first_response_count),0)::int      first_response_count,
             coalesce(sum(response_sum_sec),0)::int          response_sum_sec,
             coalesce(sum(response_count),0)::int            response_count,
             coalesce(sum(within_5min),0)::int               within_5min,
             coalesce(sum(within_15min),0)::int              within_15min,
             coalesce(sum(over_30min),0)::int                over_30min,
             coalesce(sum(awaiting_reply),0)::int            awaiting_reply,
             coalesce(sum(messages_in),0)::int               messages_in,
             coalesce(sum(messages_out),0)::int              messages_out
        FROM "omnichannel_daily_stats"
       WHERE "contact_type" IS NULL
         AND "stat_date" BETWEEN $1::date AND $2::date
         AND ${r.channel ? `"channel" = $3` : `"channel" IS NULL`}`,
      ...[r.from, r.to, ...(r.channel ? [r.channel] : [])]);
    const s = rows[0] ?? {};
    return {
      newContacts: s.new_contacts ?? 0,
      conversationsOpened: s.conversations_opened ?? 0,
      firstResponseSumSec: s.first_response_sum_sec ?? 0,
      firstResponseCount: s.first_response_count ?? 0,
      responseSumSec: s.response_sum_sec ?? 0,
      responseCount: s.response_count ?? 0,
      within5min: s.within_5min ?? 0,
      within15min: s.within_15min ?? 0,
      over30min: s.over_30min ?? 0,
      awaitingReply: s.awaiting_reply ?? 0,
      messagesIn: s.messages_in ?? 0,
      messagesOut: s.messages_out ?? 0,
    };
  }

  // ── Response performance + SLA ────────────────────────────────
  async performance(r: OmniRange) {
    const s = await this.sumStats(r);
    const total = s.firstResponseCount;
    return {
      avgFirstResponseSec: avg(s.firstResponseSumSec, s.firstResponseCount),
      avgResponseSec: avg(s.responseSumSec, s.responseCount),
      firstResponseCount: s.firstResponseCount,
      awaitingReply: s.awaitingReply,
      sla: [
        { key: 'w5', label: `Within ${SLA_BUCKETS.fast / 60} min`, value: s.within5min, pct: pct(s.within5min, total), tone: 'good' },
        { key: 'w15', label: `Within ${SLA_BUCKETS.ok / 60} min`, value: s.within15min, pct: pct(s.within15min, total), tone: 'warning' },
        { key: 'o30', label: `Over ${SLA_BUCKETS.slow / 60} min`, value: s.over30min, pct: pct(s.over30min, total), tone: 'critical' },
      ],
      messagesIn: s.messagesIn,
      messagesOut: s.messagesOut,
      /**
       * respond.io ไม่ได้บอกเวลาที่ conversation ถูกปิด จึงคำนวณ Avg. Resolution ไม่ได้
       * บอกตรง ๆ ดีกว่าโชว์ 0 ให้เข้าใจผิดว่าปิดงานได้ทันที
       */
      resolution: { available: false, reason: 'respond.io does not expose a conversation close time' },
    };
  }

  // ── ช่องทาง — ช่องที่ยังไม่ได้ต่อ ต้องบอกว่ายังไม่ได้ต่อ ─────
  async channels(r: OmniRange) {
    const [rows, connected] = await Promise.all([
      this.prisma.$queryRawUnsafe<{ channel: string; msg_in: number; msg_out: number; opened: number; frc: number; frs: number }[]>(`
        SELECT "channel",
               coalesce(sum(messages_in),0)::int msg_in,
               coalesce(sum(messages_out),0)::int msg_out,
               coalesce(sum(conversations_opened),0)::int opened,
               coalesce(sum(first_response_count),0)::int frc,
               coalesce(sum(first_response_sum_sec),0)::int frs
          FROM "omnichannel_daily_stats"
         WHERE "contact_type" IS NULL AND "channel" IS NOT NULL
           AND "stat_date" BETWEEN $1::date AND $2::date
         GROUP BY 1`, r.from, r.to),
      this.prisma.respondIoChannel.findMany({ select: { source: true } }),
    ]);

    const seen = new Map(rows.map((x) => [x.channel, x]));
    const connectedSources = new Set(connected.map((c) => c.source).filter(Boolean) as string[]);

    // The workspace may call a channel something longer ("whatsapp_cloud"). The row then stands for that
    // one, or WhatsApp would read "Not connected" above a second row that has its messages.
    const named = new Set([...connectedSources, ...seen.keys()]);
    const realKey = (key: string) => (named.has(key) ? key : [...named].sort().find((s) => kindOfSource(s)?.key === key) ?? key);
    const out = CHANNEL_CATALOGUE.map((c) => {
      const key = realKey(c.key);
      const x = seen.get(key);
      return {
        key,
        label: c.label,
        connected: connectedSources.has(key),
        messagesIn: x?.msg_in ?? 0,
        messagesOut: x?.msg_out ?? 0,
        conversations: x?.opened ?? 0,
        avgFirstResponseSec: avg(x?.frs ?? 0, x?.frc ?? 0),
      };
    });

    // ช่องทางที่มีข้อมูลแต่ไม่อยู่ใน catalogue (เช่น 'unknown') — แสดงต่อท้าย ไม่ทิ้งเงียบ ๆ
    for (const [key, x] of seen) {
      if (out.some((o) => o.key === key)) continue;
      out.push({
        key, label: CHANNEL_LABEL[key] ?? kindOfSource(key)?.label ?? key, connected: connectedSources.has(key),
        messagesIn: x.msg_in, messagesOut: x.msg_out, conversations: x.opened,
        avgFirstResponseSec: avg(x.frs, x.frc),
      });
    }
    return out;
  }

  // ── Trend รายวัน ──────────────────────────────────────────────
  async trend(r: OmniRange) {
    const rows = await this.prisma.$queryRawUnsafe<{ d: Date; opened: number; msg_in: number; msg_out: number; frs: number; frc: number }[]>(`
      SELECT "stat_date" d,
             coalesce(sum(conversations_opened),0)::int opened,
             coalesce(sum(messages_in),0)::int msg_in,
             coalesce(sum(messages_out),0)::int msg_out,
             coalesce(sum(first_response_sum_sec),0)::int frs,
             coalesce(sum(first_response_count),0)::int frc
        FROM "omnichannel_daily_stats"
       WHERE "contact_type" IS NULL
         AND ${r.channel ? `"channel" = $3` : `"channel" IS NULL`}
         AND "stat_date" BETWEEN $1::date AND $2::date
       GROUP BY 1 ORDER BY 1`, ...[r.from, r.to, ...(r.channel ? [r.channel] : [])]);

    return rows.map((x) => ({
      date: day(new Date(x.d)),
      conversations: x.opened,
      messagesIn: x.msg_in,
      messagesOut: x.msg_out,
      avgFirstResponseSec: avg(x.frs, x.frc),
    }));
  }

  // ── Audience — ต้องใช้โมดูล LINE Contacts ─────────────────────
  /**
   * type ของคนมาจาก line_contact_roles ของ Agency Care ส่วนตัวคนมาจาก respond.io
   * ถ้ายังไม่มีข้อมูลฝั่ง LINE Contacts ต้องบอกว่า "รอโมดูล" ไม่ใช่โชว์ศูนย์
   */
  async audience() {
    const total = await this.prisma.respondIoContact.count();
    const roles = await this.prisma.$queryRawUnsafe<{ contact_type: string; n: number }[]>(`
      SELECT "contact_type", count(DISTINCT "line_contact_id")::int n
        FROM "line_contact_roles" GROUP BY 1`).catch(() => null);

    if (roles === null) {
      return { available: false, reason: 'The LINE Contacts module has not been deployed yet', total, groups: [] };
    }
    const sum = roles.reduce((a, x) => a + x.n, 0);
    if (sum === 0) {
      return { available: false, reason: 'No LINE contacts have been classified yet', total, groups: [] };
    }
    const byType = new Map(roles.map((x) => [x.contact_type, x.n]));
    const groups = ['customer', 'agency', 'sales'].map((k) => ({
      key: k, label: k[0].toUpperCase() + k.slice(1), value: byType.get(k) ?? 0,
    }));
    groups.push({ key: 'unclassified', label: 'Unclassified', value: Math.max(0, total - sum) });
    return { available: true, reason: null, total, groups };
  }

  // ── Lead Journey + contact ที่จับคู่ไม่ได้ ────────────────────
  /**
   * funnel ใช้ข้อมูลฝั่ง Agency Care เท่านั้น — contact จาก respond.io ที่ยังไม่ผูกกับ
   * CustomerLead จะไม่ปรากฏใน funnel ต้องแสดงจำนวนที่หลุดออกไป ไม่ใช่ซ่อนเงียบ ๆ
   */
  async funnel(r: OmniRange) {
    const period = periodInstants(r);
    const [stageRows, contacts, linked, unreachable, lifecycles] = await Promise.all([
      this.prisma.booking.groupBy({
        by: ['status'], _count: { _all: true },
        where: { createdAt: period },
      }),
      this.prisma.respondIoContact.count(),
      this.prisma.respondIoContactLink.count({ where: { customerLeadId: { not: null } } }),
      this.prisma.respondIoContact.count({
        where: { AND: [{ OR: [{ phone: null }, { phone: '' }] }, { OR: [{ email: null }, { email: '' }] }] },
      }),
      this.prisma.respondIoContact.groupBy({ by: ['lifecycle'], _count: { _all: true } }),
    ]);

    const buckets = new Map<string, number>();
    for (const s of stageRows) {
      const b = STAGE_TO_BUCKET[s.status];
      if (!b) continue;
      buckets.set(b, (buckets.get(b) ?? 0) + s._count._all);
    }

    return {
      stages: JOURNEY.map((j) => ({ key: j.key, label: j.label, value: buckets.get(j.key) ?? 0 })),
      lost: {
        missed: buckets.get('missed') ?? 0,
        cancelled: buckets.get('cancelled') ?? 0,
      },
      coverage: {
        contacts,
        linked,
        /** contact ที่ยังไม่ผูกกับ CustomerLead — ไม่ปรากฏใน funnel ด้านบน */
        unlinked: Math.max(0, contacts - linked),
        /** ไม่มีทั้งเบอร์และอีเมล จับคู่กับ CRM ไม่ได้เลย */
        unreachable,
      },
      lifecycles: lifecycles
        .map((l) => ({ value: l.lifecycle ?? '(none)', count: l._count._all, counted: isCustomerStage(l.lifecycle) }))
        .sort((a, b) => b.count - a.count),
    };
  }

  async projectInterest(r: OmniRange) {
    const rows = await this.prisma.$queryRawUnsafe<{ project: string; n: number }[]>(`
      SELECT p project, count(*)::int n
        FROM "customer_leads" l, LATERAL unnest(l."interested_projects") p
       WHERE date((l."created_at" AT TIME ZONE 'UTC') AT TIME ZONE '${BUSINESS_TIME_ZONE}') BETWEEN $1::date AND $2::date
         AND coalesce(p,'') <> ''
       GROUP BY 1 ORDER BY 2 DESC LIMIT 12`, r.from, r.to).catch(() => []);
    return rows.map((x) => ({ project: x.project, value: x.n }));
  }

  async broadcasts(r: OmniRange) {
    const period = periodInstants(r);
    const [sent, recipients] = await Promise.all([
      this.prisma.broadcast.aggregate({
        _count: { _all: true }, _sum: { sentCount: true },
        where: { createdAt: period },
      }),
      this.prisma.broadcastRecipient.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    const byStatus = new Map(recipients.map((x) => [x.status, x._count._all]));
    return {
      broadcasts: sent._count._all,
      sent: sent._sum.sentCount ?? 0,
      delivered: byStatus.get('sent') ?? 0,
      failed: byStatus.get('failed') ?? 0,
      pending: byStatus.get('pending') ?? 0,
    };
  }

  // ── Team Performance ─────────────────────────────────────────
  /** Seller เห็นเฉพาะแถวของตัวเอง — กรองฝั่ง server ไม่ใช่ซ่อนใน frontend */
  async team(role: string | undefined, email: string | undefined) {
    const rows = await this.prisma.$queryRawUnsafe<{ assignee_id: number; assignee_name: string; contacts: number; open: number }[]>(`
      SELECT assignee_id, coalesce(max(assignee_name),'(unnamed)') assignee_name,
             count(*)::int contacts,
             count(*) FILTER (WHERE status = 'open')::int open
        FROM "respondio_contacts"
       WHERE assignee_id IS NOT NULL
       GROUP BY assignee_id ORDER BY contacts DESC`).catch(() => []);

    const all = rows.map((x) => ({
      assigneeId: x.assignee_id, name: x.assignee_name,
      contacts: x.contacts, open: x.open,
    }));

    if (this.scopeOf(role) === 'full') return { scope: 'full' as const, rows: all };

    // จับคู่ผู้ใช้ปัจจุบันกับ assignee ของ respond.io ผ่านอีเมลที่ล็อกอิน
    // (Employee ไม่มีคอลัมน์ email — อีเมลอยู่ที่ User)
    const mine = email
      ? await this.prisma.respondIoUser.findFirst({ where: { email }, select: { id: true } })
      : null;
    return { scope: 'own' as const, rows: mine ? all.filter((r) => r.assigneeId === mine.id) : [] };
  }

  // ── Needs Your Attention — ทุกแถวต้องกดไปทำงานต่อได้ ─────────
  /**
   * ไม่ใช่แค่แสดงตัวเลข ทุกแถวมี `link` ไปหน้าที่แก้ปัญหานั้นได้จริง
   * นี่คือจุดที่ทำให้หน้านี้เป็นเครื่องมือบริหาร ไม่ใช่แค่รายงาน
   */
  async attention(r: OmniRange) {
    const s = await this.sumStats(r);
    const [unlinkedContacts, openNoAssignee, staleLeads, failedRecipients] = await Promise.all([
      this.prisma.$queryRawUnsafe<{ n: number }[]>(`
        SELECT count(*)::int n FROM "respondio_contacts" c
         WHERE NOT EXISTS (SELECT 1 FROM "respondio_contact_links" l
                            WHERE l."respondio_contact_id" = c.id AND l."customer_lead_id" IS NOT NULL)`).catch(() => [{ n: 0 }]),
      this.prisma.respondIoContact.count({ where: { status: 'open', assigneeId: null } }),
      this.prisma.customerLead.count({
        where: { status: 'active', reportStatus: { in: ['open', 'first_follow_up'] }, updatedAt: { lt: new Date(Date.now() - 7 * 86_400_000) } },
      }),
      this.prisma.broadcastRecipient.count({ where: { status: 'failed' } }),
    ]);

    const items = [
      {
        key: 'awaiting', label: 'Conversations waiting for a first reply',
        value: s.awaitingReply, tone: s.awaitingReply > 0 ? 'critical' : 'good',
        hint: 'Someone asked and nobody has answered yet', link: '/conversations',
      },
      {
        key: 'unassigned', label: 'Open conversations with no assignee',
        value: openNoAssignee, tone: openNoAssignee > 0 ? 'warning' : 'good',
        hint: 'Nobody owns these yet', link: '/conversations',
      },
      {
        key: 'unlinked', label: 'respond.io contacts not linked to a lead',
        value: unlinkedContacts[0]?.n ?? 0, tone: 'serious',
        hint: 'These never appear in the Lead Journey below', link: '/settings/respondio',
      },
      {
        key: 'stale', label: 'Leads untouched for over 7 days',
        value: staleLeads, tone: staleLeads > 0 ? 'warning' : 'good',
        hint: 'Still open or on first follow-up', link: '/customers',
      },
      {
        key: 'broadcastFailed', label: 'Broadcast messages that failed',
        value: failedRecipients, tone: failedRecipients > 0 ? 'warning' : 'good',
        hint: 'Recipients that never received the message', link: '/broadcast',
      },
    ];
    return items.filter((i) => i.value > 0).concat(items.filter((i) => i.value === 0));
  }
}

/**
 * The From–To days as the instants they span in Bangkok (owner, 2026-11-28: "fix all").
 *
 * This was `new Date(from)` to `${to}T23:59:59.999Z` — UTC days. Bangkok is UTC+7, so a lead, a
 * booking or a broadcast created between 00:00 and 06:59 local was counted on the day before,
 * and the tab disagreed with every other report, which moved to the Bangkok day in #327 and on
 * 2026-11-16. Half-open, so the last second of `to` is inside its own range.
 */
export const periodInstants = (r: { from: string; to: string }) => ({
  gte: businessDayStart(new Date(r.from)),
  lt: businessDayStart(new Date(new Date(r.to).getTime() + 86_400_000)),
});
const pct = (part: number, total: number): number | null =>
  total > 0 ? Math.round((part / total) * 100) : null;
