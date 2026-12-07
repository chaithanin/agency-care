import { HttpException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { BroadcastService } from './broadcast.service';
import { CatchCron } from '../common/catch-cron';

const TH_OFFSET_MS = 7 * 60 * 60 * 1000; // Asia/Bangkok = UTC+7 (no DST)

// Thai-local parts of a UTC instant (Cloud Run runs in UTC)
function thaiParts(d: Date) {
  const t = new Date(d.getTime() + TH_OFFSET_MS);
  return {
    y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, day: t.getUTCDate(),
    dow: t.getUTCDay(),                       // 0=Sun..6=Sat
    hhmm: `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`,
    ymd: `${t.getUTCFullYear()}-${t.getUTCMonth() + 1}-${t.getUTCDate()}`,
  };
}

@Injectable()
export class BroadcastScheduler {
  private readonly logger = new Logger(BroadcastScheduler.name);

  constructor(
    private readonly db: PrismaService,
    private readonly sender: BroadcastService,
  ) {}

  // ทุกนาที — ตรวจ broadcast ที่ถึงกำหนดส่ง (scheduled ครั้งเดียว + recurring ตามรอบ)
  @Cron('0 * * * * *')
  @CatchCron()
  async tick() {
    // LINE switched off for everyone → leave scheduled broadcasts waiting (they go out once it is back on)
    if (!(await this.sender.lineOn())) return;
    const now = new Date();

    // 1) scheduled ครั้งเดียว — ถึงเวลาแล้ว
    const dueOnce = await this.db.broadcast.findMany({
      where: {
        scheduleType: 'scheduled',
        status: { in: ['approved', 'scheduled'] },
        scheduledAt: { lte: now },
      },
      select: { id: true, title: true, createdById: true },
      take: 20,
    }).catch(() => []);
    for (const b of dueOnce) {
      this.logger.log(`Auto-sending scheduled broadcast "${b.title}" (${b.id})`);
      await this.sender.sendBroadcast(b.id, b.createdById, { keepActive: false }).catch((e) => this.stopped(b.id, e));
    }

    // 2) recurring — ถึงรอบตามความถี่/วัน/เวลา (เทียบเวลาไทย) และยังไม่เกิน recurringUntil
    const recurring = await this.db.broadcast.findMany({
      where: {
        scheduleType: 'recurring',
        status: { in: ['approved', 'scheduled'] },
        OR: [{ recurringUntil: null }, { recurringUntil: { gte: now } }],
      },
      select: {
        id: true, title: true, createdById: true, recurringFreq: true,
        recurringDay: true, recurringTime: true, lastRunAt: true, updatedAt: true,
      },
      take: 50,
    }).catch(() => []);

    const np = thaiParts(now);
    for (const b of recurring) {
      if (!this.recurringDue(b, np)) continue;
      this.logger.log(`Auto-sending recurring broadcast "${b.title}" (${b.id}, ${b.recurringFreq})`);
      await this.sender.sendBroadcast(b.id, b.createdById, { keepActive: true, dueSince: b.lastRunAt }).catch((e) => this.stopped(b.id, e));
    }
  }

  /**
   * A send the rules refused is marked Failed with the reason, where somebody can see it and fix it;
   * left as Scheduled it would be refused again every minute and look as if it were still waiting.
   * Anything else (the database, the network) is tried again next minute, as before.
   */
  private async stopped(id: string, e: unknown) {
    this.logger.error(`automatic send failed ${id}: ${String(e)}`);
    if (!(e instanceof HttpException)) return;
    // only while it still waits: another server may be sending it at this moment
    const { count } = await this.db.broadcast.updateMany({ where: { id, status: { in: ['approved', 'scheduled'] }, OR: [{ lastRunAt: null }, { lastRunAt: { lt: new Date(Date.now() - 60_000) } }] }, data: { status: 'failed' } });
    if (count) await this.db.broadcastLog.create({ data: { broadcastId: id, action: 'not_sent', detail: e.message.slice(0, 500) } });
  }

  // due เมื่อ: ถึงวัน+เวลาที่กำหนด (เวลาไทย) และยังไม่เคยยิงในรอบนี้ (lastRunAt คนละวัน)
  private recurringDue(
    b: { recurringFreq: string | null; recurringDay: number | null; recurringTime: string | null; lastRunAt: Date | null; updatedAt?: Date },
    np: ReturnType<typeof thaiParts>,
  ): boolean {
    const time = b.recurringTime || '08:00';
    if (np.hhmm < time) return false;                 // ยังไม่ถึงเวลาวันนี้

    // เคยยิงไปแล้ววันนี้ (เวลาไทย)? → ข้าม กันซ้ำ
    if (b.lastRunAt) {
      const lp = thaiParts(b.lastRunAt);
      if (lp.ymd === np.ymd) return false;
    }

    // Scheduled (or approved) after today's time: the first one is the next round. Nothing else touches
    // the row while it waits, so `updatedAt` is when that happened.
    if (b.updatedAt) {
      const since = thaiParts(b.updatedAt);
      if (since.ymd === np.ymd && since.hhmm > time) return false;
    }

    switch (b.recurringFreq) {
      case 'daily':   return true;
      // null day → default (Mon / 1st) แทนการยิงทุกวัน
      case 'weekly':  return (b.recurringDay ?? 1) === np.dow;
      case 'monthly': return (b.recurringDay ?? 1) === np.day;
      default:        return false;
    }
  }
}
