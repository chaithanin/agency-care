import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { notifEnabled } from '../notification/notif-enabled.util';
import { CatchCron } from '../common/catch-cron';

/**
 * แจ้งเตือนดีลรายวัน — สรุป "ดีลที่ต้องดูแล" ให้เจ้าของแต่ละคน 1 ครั้ง/วัน
 * ส่ง in-app ให้เจ้าของดีลเท่านั้น (ไม่ broadcast หาสตาฟทั้งteam) และรวมเป็นสรุป
 * ไม่ยิงรายดีลเพื่อเลี่ยงสแปมและไม่ซ้ำกับ task reminder
 */
@Injectable()
export class DealsScheduler {
  private readonly logger = new Logger(DealsScheduler.name);

  constructor(
    private prisma: PrismaService,
    private notify: NotificationService,
  ) {}

  @Cron('5 8 * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async dailyDealDigest() {
    if (!(await notifEnabled(this.prisma, 'deal_digest'))) return;
    const now = new Date();
    const stages = await this.prisma.dealStage.findMany({ select: { key: true, isWon: true, isLost: true } });
    const openKeys = new Set(stages.filter((s) => !s.isWon && !s.isLost).map((s) => s.key));

    const deals = await this.prisma.booking.findMany({
      where: { deletedAt: null, status: { in: [...openKeys] } },
      select: { saleId: true, nextFollowUpAt: true, stageChangedAt: true, updatedAt: true },
      take: 5000,
    });

    // จัดกลุ่มตามเจ้าของ (sale) แล้วนับ overdue + stale
    type Agg = { overdue: number; stale: number };
    const byOwner = new Map<string, Agg>();
    const STALE_DAYS = 14;
    for (const d of deals) {
      if (!d.saleId) continue;
      const a = byOwner.get(d.saleId) ?? { overdue: 0, stale: 0 };
      if (d.nextFollowUpAt && d.nextFollowUpAt < now) a.overdue++;
      const last = d.stageChangedAt ?? d.updatedAt;
      if ((now.getTime() - new Date(last).getTime()) / 86400000 > STALE_DAYS) a.stale++;
      byOwner.set(d.saleId, a);
    }

    let sent = 0;
    for (const [userId, a] of byOwner) {
      if (a.overdue === 0 && a.stale === 0) continue;
      const parts: string[] = [];
      if (a.overdue) parts.push(`overdue ${a.overdue}`);
      if (a.stale) parts.push(`stale >14d ${a.stale}`);
      await this.notify
        .createInApp(userId, '📊 Deals to follow up today', parts.join(' · '), 'deal_digest', '/deals?nextAction=overdue')
        .catch(() => {});
      sent++;
    }
    this.logger.log(`dailyDealDigest: notified ${sent} owner(s)`);
  }
}
