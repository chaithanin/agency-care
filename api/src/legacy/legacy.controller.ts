import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { LegacyService } from './legacy.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('legacy')
export class LegacyController {
  constructor(private readonly svc: LegacyService) {}

  /** Phase 2 — ดูผลจำแนกก่อน ยังไม่แก้ข้อมูล */
  @Get('dry-run')
  @Roles('admin', 'manager', 'super_admin')
  dryRun() { return this.svc.dryRun(); }

  @Get('summary')
  @Roles('admin', 'manager', 'super_admin', 'closer', 'sales', 'staff', 'read_only')
  summary() { return this.svc.legacySummary(); }

  @Get('records')
  @Roles('admin', 'manager', 'super_admin', 'closer', 'sales', 'staff', 'read_only')
  records(@CurrentUser() user: RequestUser, @Query() q: any) {
    const isManager = ['manager', 'super_admin', 'admin'].includes(user.role ?? user.activeRole ?? '');
    return this.svc.legacyList({ ...q, viewerUserId: user.id, isManager });
  }

  /** Phase 4 — ติดป้ายข้อมูลเก่า (ไม่ลบ ไม่ย้าย) */
  @Post('backfill')
  @Roles('super_admin', 'admin')
  backfill(@CurrentUser() user: RequestUser, @Body() body: any) { return this.svc.backfill(user, body ?? {}); }

  @Post('customers/:id/activate')
  @Roles('admin', 'manager', 'super_admin')
  activate(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { ownerEmployeeId?: string }) {
    return this.svc.activateCustomer(user, id, body?.ownerEmployeeId);
  }
}
