import { Body, Controller, Get, Patch } from '@nestjs/common';
import { Roles } from '../auth/guards';
import { DailyComplianceService, ComplianceSettings } from './daily-compliance.service';

@Controller('daily-compliance')
export class DailyComplianceController {
  constructor(private readonly svc: DailyComplianceService) {}

  @Get('kpi')
  @Roles('admin', 'manager', 'super_admin', 'closer')
  kpi() {
    return this.svc.kpi();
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
  update(@Body() body: Partial<ComplianceSettings>) {
    return this.svc.updateSettings(body);
  }

  // Dry-run — ปลอดภัย ไม่ส่งจริง
  @Get('preview')
  @Roles('admin', 'manager', 'super_admin')
  preview() {
    return this.svc.preview();
  }
}
