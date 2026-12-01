import { Body, Controller, Get, Patch, Query } from '@nestjs/common';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { DailyComplianceService, ComplianceSettings } from './daily-compliance.service';

@Controller('daily-compliance')
export class DailyComplianceController {
  constructor(private readonly svc: DailyComplianceService) {}

  @Get('kpi')
  @Roles('admin', 'manager', 'super_admin', 'closer')
  kpi(@Query('team') team?: string, @Query('seller') seller?: string) {
    return this.svc.kpi(team, seller);
  }

  @Get('report')
  @Roles('admin', 'manager', 'super_admin', 'closer')
  report() {
    return this.svc.rows();
  }

  @Get('settings')
  @Roles('admin', 'manager', 'super_admin')
  settings() {
    return this.svc.getSettings();
  }

  @Patch('settings')
  @Roles('admin', 'manager', 'super_admin')
  update(@Body() body: Partial<ComplianceSettings>, @CurrentUser() user?: RequestUser) {
    return this.svc.updateSettings(body, user?.id);
  }

  // Dry-run — ปลอดภัย ไม่ส่งจริง
  @Get('preview')
  @Roles('admin', 'manager', 'super_admin')
  preview() {
    return this.svc.preview();
  }
}
