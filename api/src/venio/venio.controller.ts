import { Controller, Get, Optional, Post, Query } from '@nestjs/common';
import { VenioService } from './venio.service';
import { Roles } from '../auth/guards';
import { AuditService } from '../audit/audit.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

// อ่านข้อมูลเก่าได้ทุก role ที่ล็อกอิน — การนำเข้า (@Post) ยังจำกัดไว้ด้านล่าง
@Roles('admin', 'super_admin', 'manager', 'closer', 'sales', 'staff', 'read_only')
@Controller('venio')
export class VenioController {
  constructor(
    private svc: VenioService,
    // History drawer (owner, 2026-12-01). Optional so a bare test can build the controller.
    @Optional() private audit?: AuditService,
  ) {}

  /**
   * Whether the server has Venio's API credentials. The pages ask this first so they can say
   * "not connected" plainly instead of each one failing on its own with an error box.
   */
  @Get('status')
  status() {
    return this.svc.status();
  }

  // รายการค่าใช้จ่ายจาก Venio (live)
  @Get('expenses')
  expenses(@Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.fetchExpenses(from, to);
  }

  // รายการ Deal จาก Venio (live) — a manager reads all; anyone else the deals of their own agencies (2026-12-10)
  @Get('deals')
  deals(@CurrentUser() user: RequestUser) {
    return this.svc.dealsFor(user);
  }

  // auto-probe — หา endpoint conversation/activity จริงของ Venio (docx 77)
  @Get('probe-conversations')
  probeConversations() {
    return this.svc.probeConversations();
  }

  // deep probe — ยิง endpoint ที่เจอด้วย param จริง เพื่อหา query shape ที่คืนข้อมูล
  @Get('probe-conversations-deep')
  probeConversationsDeep() {
    return this.svc.probeConversationsDeep();
  }

  // scan — ยิง /Conversations หลาย customer หาว่ามีใครมีแชตจริง
  @Get('probe-conversations-scan')
  probeConversationsScan(@Query('limit') limit?: string) {
    return this.svc.probeConversationsScan(limit ? Number(limit) : 60);
  }

  // ดึง deals จาก Venio แล้ว upsert เข้า DB (link agency by code)
  @Roles('admin', 'super_admin', 'manager')
  @Post('import-deals')
  async importDeals(@CurrentUser() user?: RequestUser) {
    const res = await this.svc.importDeals();
    // One row for the import - counts only, the deals stay in venio_deals.
    if (user?.id) void this.audit?.log(user.id, 'create', 'venio_import', undefined, { via: 'venio_deals', ...res })?.catch(() => {});
    return res;
  }

}
