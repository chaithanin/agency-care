import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { RETENTION_MONTHS } from './omnichannel.constants';
import { describeError } from '../common/swallow';
import { CatchCron } from '../common/catch-cron';

/**
 * ตัวคำนวณล่วงหน้า — respond.io ห้ามเรียกสดตอนผู้ใช้เปิดหน้า
 *
 *   respond.io API → ตาราง mirror (respondio_*) → omnichannel_daily_stats → Dashboard
 *
 * หน้า dashboard อ่านจาก omnichannel_daily_stats อย่างเดียว ไม่แตะ respondio_messages เลย
 *
 * เก็บ "ผลรวมกับจำนวน" ไม่ใช่ค่าเฉลี่ยสำเร็จรูป — ค่าเฉลี่ยของค่าเฉลี่ยไม่เท่ากับ
 * ค่าเฉลี่ยจริง พอผู้ใช้เลือกช่วง 7 วันหรือ This Month ตัวเลขจะเพี้ยนทันที
 */
@Injectable()
export class OmnichannelRollupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(OmnichannelRollupService.name);
  private running = false;

  constructor(private prisma: PrismaService) {}

  /**
   * ตอนบูตครั้งแรก ถ้าตารางสรุปยังว่าง ให้สร้างย้อนหลังให้เลยหนึ่งรอบ
   *
   * ไม่งั้นหลัง deploy หน้า Omnichannel จะว่างจนกว่า cron รอบถัดไปจะมา (นานสุดเกือบชั่วโมง)
   * แล้วต้องมีคนจำไปกดปุ่ม rebuild เอง — ทำให้อัตโนมัติจบกว่า
   *
   * รันแบบไม่บล็อกการบูต และเช็คว่าตารางว่างจริงก่อน จึงปลอดภัยถ้ามีหลาย instance
   * (ต่อให้ชนกัน upsert ก็เขียนทับด้วยค่าเดิม)
   */
  onApplicationBootstrap() {
    if (process.env.OMNICHANNEL_ROLLUP_DISABLED === 'true') return;
    setTimeout(() => { void this.seedIfEmpty(); }, 20_000);
  }

  private async seedIfEmpty() {
    try {
      const rows = await this.prisma.$queryRawUnsafe<{ n: number }[]>(
        `SELECT count(*)::int n FROM "omnichannel_daily_stats"`);
      if ((rows[0]?.n ?? 0) > 0) return;
      this.logger.log('omnichannel summary is empty — building the first rollup');
      // ย้อนหลังให้ครบเท่าที่เก็บ (13 เดือน) เพราะเวลาข้อความถูกเติมย้อนหลังไว้แล้ว
      await this.rollup(RETENTION_MONTHS * 31);
    } catch (e) {
      this.logger.warn(`initial rollup skipped: ${describeError(e).slice(0, 160)}`);
    }
  }

  /** ทุกชั่วโมงนาทีที่ 12 — ตรงกับความถี่ที่ระบุไว้สำหรับ response time / SLA */
  @Cron('12 * * * *')
  @CatchCron()
  async hourly() {
    if (process.env.OMNICHANNEL_ROLLUP_DISABLED === 'true') return;
    await this.rollup(30).catch((e) => this.logger.error(`rollup failed: ${describeError(e)}`));
  }

  /**
   * คำนวณย้อนหลัง `days` วันแล้ว upsert — รันซ้ำได้ ผลลัพธ์เท่าเดิม
   * คืนจำนวนแถวที่เขียน เพื่อให้ปุ่ม "Rebuild now" รายงานกลับได้
   */
  async rollup(days = 30): Promise<{ rows: number; from: string; to: string }> {
    if (this.running) return { rows: 0, from: '', to: '' };
    this.running = true;
    const started = Date.now();
    try {
      const to = new Date();
      const from = new Date(to.getTime() - days * 86_400_000);
      const fromDay = from.toISOString().slice(0, 10);
      const toDay = to.toISOString().slice(0, 10);

      const rows = await this.computeAndStore(fromDay, toDay);
      await this.prune();
      this.logger.log(`omnichannel rollup ${fromDay}..${toDay}: ${rows} rows in ${Date.now() - started}ms`);
      return { rows, from: fromDay, to: toDay };
    } finally {
      this.running = false;
    }
  }

  /**
   * หัวใจของการคำนวณ
   *
   * - `paired`  : ทุกข้อความขาเข้า จับคู่กับข้อความขาออกถัดไปของ contact เดียวกัน
   * - `burst`   : ข้อความขาเข้าที่เป็น "ข้อความแรกที่รออยู่" ของรอบนั้น
   *               ลูกค้าพิมพ์ติดกันสามบรรทัด ต้องนับจากบรรทัดแรก ไม่ใช่บรรทัดที่สาม
   *               ทำได้โดยจัดกลุ่มตามข้อความขาออกก่อนหน้า แล้วเอาอันแรกของกลุ่ม
   * - ข้อความขาเข้าที่ยังไม่มีใครตอบ นับแยกไว้ที่ awaiting_reply ไม่ปล่อยให้หายจากค่าเฉลี่ย
   */
  private async computeAndStore(fromDay: string, toDay: string): Promise<number> {
    const sql = `
-- หา source ของข้อความ: respondio_channels ครอบคลุมแค่ 1,450 จาก 1,731 ข้อความ
-- ส่วน respondio_contact_channels ครอบคลุม 1,728 และ fallback รายคนเก็บที่เหลืออีก 3
-- รวมสามชั้นแล้วได้ครบ 100% ไม่เหลือ 'unknown' (ตรวจกับข้อมูลจริงแล้ว)
WITH base AS (
  SELECT m.contact_id,
         m.traffic,
         m.sent_at,
         coalesce(ch.source, cc.source, cc2.source, 'unknown') AS channel
    FROM "respondio_messages" m
    LEFT JOIN "respondio_channels" ch ON ch.id = m.channel_id
    LEFT JOIN "respondio_contact_channels" cc ON cc.id = m.channel_id
    LEFT JOIN LATERAL (
      SELECT x.source FROM "respondio_contact_channels" x
       WHERE x.contact_id = m.contact_id
       ORDER BY x.last_message_at DESC NULLS LAST
       LIMIT 1) cc2 ON true
   WHERE m.sent_at IS NOT NULL
),
paired AS (
  SELECT i.contact_id,
         i.channel,
         i.sent_at AS in_at,
         (SELECT min(o.sent_at) FROM base o
           WHERE o.contact_id = i.contact_id AND o.traffic = 'outgoing' AND o.sent_at > i.sent_at) AS out_at,
         (SELECT max(o2.sent_at) FROM base o2
           WHERE o2.contact_id = i.contact_id AND o2.traffic = 'outgoing' AND o2.sent_at < i.sent_at) AS prev_out
    FROM base i
   WHERE i.traffic = 'incoming'
),
burst AS (
  SELECT * FROM (
    SELECT p.*,
           row_number() OVER (
             PARTITION BY p.contact_id, coalesce(p.prev_out, TIMESTAMP 'epoch')
             ORDER BY p.in_at
           ) AS rn
      FROM paired p
  ) x WHERE rn = 1
),
-- ทุกคู่ตอบกลับ (ไม่ใช่เฉพาะครั้งแรก) → Avg. Response
resp AS (
  SELECT date(in_at) d, channel,
         count(*) FILTER (WHERE out_at IS NOT NULL)::int cnt,
         coalesce(sum(extract(epoch FROM (out_at - in_at)))::int, 0) sum_sec
    FROM paired
   WHERE date(in_at) BETWEEN $1::date AND $2::date
   GROUP BY 1, 2
),
-- ครั้งแรกของแต่ละรอบ → Avg. First Response + SLA
first AS (
  SELECT date(in_at) d, channel,
         count(*) FILTER (WHERE out_at IS NOT NULL)::int cnt,
         coalesce(sum(extract(epoch FROM (out_at - in_at))) FILTER (WHERE out_at IS NOT NULL)::int, 0) sum_sec,
         count(*) FILTER (WHERE out_at IS NOT NULL AND extract(epoch FROM (out_at - in_at)) <= 300)::int w5,
         count(*) FILTER (WHERE out_at IS NOT NULL AND extract(epoch FROM (out_at - in_at)) <= 900)::int w15,
         count(*) FILTER (WHERE out_at IS NOT NULL AND extract(epoch FROM (out_at - in_at)) > 1800)::int o30,
         count(*) FILTER (WHERE out_at IS NULL)::int awaiting
    FROM burst
   WHERE date(in_at) BETWEEN $1::date AND $2::date
   GROUP BY 1, 2
),
vol AS (
  SELECT date(sent_at) d, channel,
         count(*) FILTER (WHERE traffic = 'incoming')::int msg_in,
         count(*) FILTER (WHERE traffic = 'outgoing')::int msg_out
    FROM base
   WHERE date(sent_at) BETWEEN $1::date AND $2::date
   GROUP BY 1, 2
),
-- conversation "เปิด" = วันที่มีข้อความแรกของ contact นั้น
opened AS (
  SELECT d, channel, count(*)::int cnt FROM (
    SELECT contact_id,
           date(min(sent_at)) d,
           (array_agg(channel ORDER BY sent_at))[1] channel
      FROM base GROUP BY contact_id
  ) f WHERE d BETWEEN $1::date AND $2::date GROUP BY 1, 2
),
newc AS (
  SELECT date(remote_created_at) d, 'unknown'::text channel, count(*)::int cnt
    FROM "respondio_contacts"
   WHERE remote_created_at IS NOT NULL
     AND date(remote_created_at) BETWEEN $1::date AND $2::date
   GROUP BY 1, 2
),
keys AS (
  SELECT d, channel FROM resp
  UNION SELECT d, channel FROM first
  UNION SELECT d, channel FROM vol
  UNION SELECT d, channel FROM opened
  UNION SELECT d, channel FROM newc
)
SELECT k.d AS stat_date, k.channel,
       coalesce(n.cnt, 0)        AS new_contacts,
       coalesce(op.cnt, 0)       AS conversations_opened,
       coalesce(f.sum_sec, 0)    AS first_response_sum_sec,
       coalesce(f.cnt, 0)        AS first_response_count,
       coalesce(r.sum_sec, 0)    AS response_sum_sec,
       coalesce(r.cnt, 0)        AS response_count,
       coalesce(f.w5, 0)         AS within_5min,
       coalesce(f.w15, 0)        AS within_15min,
       coalesce(f.o30, 0)        AS over_30min,
       coalesce(f.awaiting, 0)   AS awaiting_reply,
       coalesce(v.msg_in, 0)     AS messages_in,
       coalesce(v.msg_out, 0)    AS messages_out
  FROM keys k
  LEFT JOIN resp   r  ON r.d = k.d  AND r.channel = k.channel
  LEFT JOIN first  f  ON f.d = k.d  AND f.channel = k.channel
  LEFT JOIN vol    v  ON v.d = k.d  AND v.channel = k.channel
  LEFT JOIN opened op ON op.d = k.d AND op.channel = k.channel
  LEFT JOIN newc   n  ON n.d = k.d  AND n.channel = k.channel`;

    interface Row {
      stat_date: Date; channel: string;
      new_contacts: number; conversations_opened: number;
      first_response_sum_sec: number; first_response_count: number;
      response_sum_sec: number; response_count: number;
      within_5min: number; within_15min: number; over_30min: number;
      awaiting_reply: number; messages_in: number; messages_out: number;
    }
    const rows = await this.prisma.$queryRawUnsafe<Row[]>(sql, fromDay, toDay);
    if (!rows.length) return 0;

    // แถวรวมทุกช่องทาง (channel = NULL) — คำนวณจากแถวรายช่องทาง ไม่ query ซ้ำ
    const totals = new Map<string, Row>();
    for (const r of rows) {
      const key = new Date(r.stat_date).toISOString().slice(0, 10);
      const t = totals.get(key) ?? { ...r, channel: '', new_contacts: 0, conversations_opened: 0,
        first_response_sum_sec: 0, first_response_count: 0, response_sum_sec: 0, response_count: 0,
        within_5min: 0, within_15min: 0, over_30min: 0, awaiting_reply: 0, messages_in: 0, messages_out: 0 };
      t.new_contacts += r.new_contacts;
      t.conversations_opened += r.conversations_opened;
      t.first_response_sum_sec += r.first_response_sum_sec;
      t.first_response_count += r.first_response_count;
      t.response_sum_sec += r.response_sum_sec;
      t.response_count += r.response_count;
      t.within_5min += r.within_5min;
      t.within_15min += r.within_15min;
      t.over_30min += r.over_30min;
      t.awaiting_reply += r.awaiting_reply;
      t.messages_in += r.messages_in;
      t.messages_out += r.messages_out;
      totals.set(key, t);
    }

    const values: string[] = [];
    const params: unknown[] = [];
    const push = (r: Row, channel: string | null) => {
      const i = params.length;
      values.push(`($${i + 1}::date,$${i + 2},NULL,$${i + 3}::int,$${i + 4}::int,0,` +
        `$${i + 5}::int,$${i + 6}::int,$${i + 7}::int,$${i + 8}::int,0,0,` +
        `$${i + 9}::int,$${i + 10}::int,$${i + 11}::int,$${i + 12}::int,$${i + 13}::int,$${i + 14}::int,NOW())`);
      params.push(
        new Date(r.stat_date).toISOString().slice(0, 10), channel,
        r.new_contacts, r.conversations_opened,
        r.first_response_sum_sec, r.first_response_count, r.response_sum_sec, r.response_count,
        r.within_5min, r.within_15min, r.over_30min, r.awaiting_reply, r.messages_in, r.messages_out,
      );
    };
    for (const r of rows) push(r, r.channel);
    for (const [day, t] of totals) push({ ...t, stat_date: new Date(day) }, null);

    await this.prisma.$executeRawUnsafe(`
      INSERT INTO "omnichannel_daily_stats"
        ("stat_date","channel","contact_type","new_contacts","conversations_opened","conversations_resolved",
         "first_response_sum_sec","first_response_count","response_sum_sec","response_count",
         "resolution_sum_sec","resolution_count",
         "within_5min","within_15min","over_30min","awaiting_reply","messages_in","messages_out","computed_at")
      VALUES ${values.join(',')}
      -- ต้องตรงกับ expression index ที่สร้างไว้ใน PrismaService: Postgres ถือว่า NULL
      -- ไม่ซ้ำกับ NULL ถ้าใช้ unique ธรรมดา แถวรวม (channel IS NULL) จะซ้ำขึ้นเรื่อย ๆ ทุกชั่วโมง
      ON CONFLICT ("stat_date", coalesce("channel",''), coalesce("contact_type",'')) DO UPDATE SET
        "new_contacts" = EXCLUDED."new_contacts",
        "conversations_opened" = EXCLUDED."conversations_opened",
        "first_response_sum_sec" = EXCLUDED."first_response_sum_sec",
        "first_response_count" = EXCLUDED."first_response_count",
        "response_sum_sec" = EXCLUDED."response_sum_sec",
        "response_count" = EXCLUDED."response_count",
        "within_5min" = EXCLUDED."within_5min",
        "within_15min" = EXCLUDED."within_15min",
        "over_30min" = EXCLUDED."over_30min",
        "awaiting_reply" = EXCLUDED."awaiting_reply",
        "messages_in" = EXCLUDED."messages_in",
        "messages_out" = EXCLUDED."messages_out",
        "computed_at" = NOW()`, ...params);

    return values.length;
  }

  /** ตัดข้อมูลเก่าเกิน RETENTION_MONTHS ทิ้ง — ตารางจะได้ไม่โตไม่มีที่สิ้นสุด */
  private async prune() {
    await this.prisma.$executeRawUnsafe(
      `DELETE FROM "omnichannel_daily_stats" WHERE "stat_date" < (CURRENT_DATE - INTERVAL '${RETENTION_MONTHS} months')`,
    ).catch(() => {});
  }
}
