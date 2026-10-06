import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { OmnichannelService } from './omnichannel.service';
import { OmnichannelRollupService } from './omnichannel-rollup.service';
import { bangkokToday } from '../common/day-range';

const today = () => bangkokToday();
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/**
 * Omnichannel Overview — อ่านจากตารางสรุปรายวันอย่างเดียว
 * ไม่มี endpoint ไหนเรียก respond.io สดตอนผู้ใช้เปิดหน้า
 */
@UseGuards(JwtAuthGuard)
@Controller('omnichannel')
export class OmnichannelController {
  constructor(
    private readonly svc: OmnichannelService,
    private readonly rollup: OmnichannelRollupService,
  ) {}

  /**
   * ทุกกล่องในหน้ามาจากคำขอเดียว — Global Filter เปลี่ยนแล้วทุกกล่องเปลี่ยนพร้อมกัน
   * ไม่ใช่บางกล่องเปลี่ยนบางกล่องไม่เปลี่ยน
   */
  @Get()
  async overview(
    @CurrentUser() user: RequestUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('channel') channel?: string,
  ) {
    this.svc.assertCanRead(user?.role);
    const r = { from: from || daysAgo(29), to: to || today(), channel: channel || undefined };

    const [meta, overview, performance, channels, trend, audience, funnel, projects, broadcasts, team, attention] =
      await Promise.all([
        this.svc.meta(),
        this.svc.overview(r),
        this.svc.performance(r),
        this.svc.channels(r),
        this.svc.trend(r),
        this.svc.audience(),
        this.svc.funnel(r),
        this.svc.projectInterest(r),
        this.svc.broadcasts(r),
        this.svc.team(user?.role, user?.email),
        this.svc.attention(r),
      ]);

    return { range: r, meta, ...overview, performance, channels, trend, audience, funnel, projects, broadcasts, team, attention };
  }

  /** สร้างตารางสรุปใหม่ตามสั่ง — ปกติ cron ทำให้ทุกชั่วโมงอยู่แล้ว */
  @Roles('admin', 'manager', 'super_admin')
  @Post('rebuild')
  rebuild(@Query('days') days?: string) {
    return this.rollup.rollup(days ? Math.min(Number(days), 400) : 30);
  }
}
