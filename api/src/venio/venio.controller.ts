import { Controller, Get, Post, Query } from '@nestjs/common';
import { VenioService } from './venio.service';
import { Roles } from '../auth/guards';

// อ่านข้อมูลเก่าได้ทุก role ที่ล็อกอิน — การนำเข้า (@Post) ยังจำกัดไว้ด้านล่าง
@Roles('admin', 'super_admin', 'manager', 'closer', 'sales', 'staff', 'read_only')
@Controller('venio')
export class VenioController {
  constructor(private svc: VenioService) {}

  /**
   * Whether the server has Venio's API credentials. The pages ask this first so they can say
   * "not connected" plainly instead of each one failing on its own with an error box.
   */
  @Get('status')
  status() {
    return this.svc.status();
  }

  // ดึงลูกค้าจาก Venio แล้ว upsert เข้า Agency
  /** `?dryRun=1` reports what it would change and writes nothing. */
  @Roles('admin', 'super_admin', 'manager')
  @Post('import-customers')
  importCustomers(@Query('dryRun') dryRun?: string) {
    return this.svc.importCustomers(dryRun === '1' || dryRun === 'true');
  }

  // รายการค่าใช้จ่ายจาก Venio (live)
  @Get('expenses')
  expenses(@Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.fetchExpenses(from, to);
  }

  // รายการ Deal จาก Venio (live)
  @Get('deals')
  deals() {
    return this.svc.fetchDeals();
  }

  // debug ชั่วคราว — ดูโครงสร้าง raw ของ deal (เพื่อแก้ seller mapping)
  @Get('deals-debug')
  dealsDebug() {
    return this.svc.fetchDealsRawSample();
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
  importDeals() {
    return this.svc.importDeals();
  }

  // deals ที่เก็บใน DB (ค้นย้อนหลัง)
  @Get('deals-db')
  dealsDb(
    @Query('search') search?: string,
    @Query('stage') stage?: string,
    @Query('agencyId') agencyId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.listStoredDeals({ search, stage, agencyId, limit });
  }
}
