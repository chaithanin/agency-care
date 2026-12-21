import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { notifEnabled } from '../../notification/notif-enabled.util';
import { AgencyActivityService } from './agency-activity.service';

/**
 * A-01: สรุปกิจกรรมเอเจนซี่ของเมื่อวาน ทุกวัน 08:30 น. เวลาไทย
 * ปิดทั้งระบบได้ที่ Notification Center (notif_type = agency_daily_summary) และปิดรายคนได้ที่ Notification Settings
 */
@Injectable()
export class AgencyActivityScheduler {
  private readonly logger = new Logger(AgencyActivityScheduler.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: AgencyActivityService,
  ) {}

  @Cron('30 8 * * *', { timeZone: 'Asia/Bangkok' })
  async dailyAgencySummary() {
    if (!(await notifEnabled(this.prisma, 'agency_daily_summary'))) return;
    try {
      const r = await this.activity.sendDailySummary();
      this.logger.log(`dailyAgencySummary ${r.date}: ${r.skipped ?? `sent to ${r.sent} user(s)`}`);
    } catch (e) {
      this.logger.warn(`dailyAgencySummary failed: ${(e as Error).message}`);
    }
  }
}
