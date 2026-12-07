import { ConflictException, HttpException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { BroadcastService } from './broadcast.service';
import { CatchCron } from '../common/catch-cron';
import { onRoundDay, Repeat, roundTime, thaiParts, untilFrom } from './broadcast-schedule.rules';

/** A send takes minutes at most. Longer than this and the server stopped in the middle of it. */
const STUCK_MS = 30 * 60 * 1000;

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
    await this.unstick();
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
      await this.sender.sendBroadcast(b.id, await this.scheduledBy(b), { keepActive: false }).catch((e) => this.stopped(b.id, e));
    }

    // 2) recurring — ถึงรอบตามความถี่/วัน/เวลา (เทียบเวลาไทย) และยังไม่เกิน recurringUntil
    const recurring = await this.db.broadcast.findMany({
      where: {
        scheduleType: 'recurring',
        status: { in: ['approved', 'scheduled'] },
        OR: [{ recurringUntil: null }, { recurringUntil: { gte: untilFrom(now) } }],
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
      await this.sender.sendBroadcast(b.id, await this.scheduledBy(b), { keepActive: true, dueSince: b.lastRunAt }).catch((e) => this.stopped(b.id, e));
    }
  }

  /**
   * Who is behind an automatic send: whoever submitted it, not whoever wrote the first draft. A
   * manager may take a team leader's draft, point it at customers and schedule it.
   */
  private async scheduledBy(b: { id: string; createdById: string }) {
    const log = await this.db.broadcastLog.findFirst({
      where: { broadcastId: b.id, action: { in: ['submitted', 'scheduled'] } }, orderBy: { createdAt: 'desc' }, select: { userId: true },
    });
    return log?.userId ?? b.createdById;
  }

  /** One left as Sending by a server that stopped. Nothing else would ever touch it again. */
  private async unstick() {
    const where = { status: 'sending', updatedAt: { lt: new Date(Date.now() - STUCK_MS) } };
    const rows = await this.db.broadcast.findMany({ where, select: { id: true }, take: 20 }).catch(() => []);
    for (const { id } of rows) {
      const { count } = await this.db.broadcast.updateMany({ where: { id, ...where }, data: { status: 'failed' } });
      if (count) await this.db.broadcastLog.create({ data: { broadcastId: id, action: 'not_sent', detail: 'The server stopped while sending. Some people may have received it already.' } });
    }
  }

  /**
   * A send the rules refused is marked Failed with the reason, where somebody can see it and fix it;
   * left as Scheduled it would be refused again every minute and look as if it were still waiting.
   * Anything else (the database, the network) is tried again next minute, as before.
   */
  private async stopped(id: string, e: unknown) {
    this.logger.error(`automatic send failed ${id}: ${String(e)}`);
    // a conflict: another server is sending it, or somebody just changed it
    if (!(e instanceof HttpException) || e instanceof ConflictException) return;
    // only while it still waits: another server may be sending it at this moment
    const { count } = await this.db.broadcast.updateMany({ where: { id, status: { in: ['approved', 'scheduled'] }, OR: [{ lastRunAt: null }, { lastRunAt: { lt: new Date(Date.now() - 60_000) } }] }, data: { status: 'failed' } });
    if (count) await this.db.broadcastLog.create({ data: { broadcastId: id, action: 'not_sent', detail: e.message.slice(0, 500) } });
  }

  // due เมื่อ: ถึงวัน+เวลาที่กำหนด (เวลาไทย) และยังไม่เคยยิงในรอบนี้ (lastRunAt คนละวัน)
  private recurringDue(
    b: Repeat & { lastRunAt: Date | null; updatedAt?: Date },
    np: ReturnType<typeof thaiParts>,
  ): boolean {
    const time = roundTime(b);
    if (np.hhmm < time) return false;                 // ยังไม่ถึงเวลาวันนี้

    // เคยยิงไปแล้ววันนี้ (เวลาไทย)? → ข้าม กันซ้ำ
    if (b.lastRunAt && thaiParts(b.lastRunAt).date === np.date) return false;

    // Scheduled (or approved) after today's time: the first one is the next round. Nothing else touches
    // the row while it waits, so `updatedAt` is when that happened.
    if (b.updatedAt) {
      const since = thaiParts(b.updatedAt);
      if (since.date === np.date && since.hhmm > time) return false;
    }
    return onRoundDay(b, np);
  }
}
