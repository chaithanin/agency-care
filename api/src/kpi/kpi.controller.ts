import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common'
import { KpiService } from './kpi.service'
import { Roles } from '../auth/guards'
import { CurrentUser, RequestUser } from '../common/current-user.decorator'

@Controller('kpi')
export class KpiController {
  constructor(private service: KpiService) {}

  @Get('org')
  getOrg(@Query('period') period: string) {
    const p = period ?? new Date().toISOString().slice(0, 7)
    return this.service.getOrgKpi(p)
  }

  /** ตั้งเป้า KPI ให้ seller คนเดียว — เฉพาะ manager/admin/closer */
  @Roles('admin', 'super_admin', 'manager', 'closer')
  @Post('target/:employeeId')
  setTarget(@Param('employeeId') employeeId: string, @Query('period') period: string, @Body() body: any) {
    const p = period ?? new Date().toISOString().slice(0, 7)
    return this.service.setTarget(employeeId, p, body)
  }

  /** ตั้งเป้าให้หลาย seller พร้อมกัน */
  @Roles('admin', 'super_admin', 'manager', 'closer')
  @Post('target-bulk')
  setTargetBulk(@Query('period') period: string, @Body() body: { employeeIds: string[]; [k: string]: any }) {
    const p = period ?? new Date().toISOString().slice(0, 7)
    const { employeeIds, ...dto } = body
    return this.service.setTargetBulk(employeeIds ?? [], p, dto)
  }

  @Get('team')
  getTeam(@Query('period') period: string, @Query('teamId') teamId?: string) {
    const p = period ?? new Date().toISOString().slice(0, 7)
    return this.service.getTeamKpi(p, teamId)
  }

  @Roles('admin', 'closer')
  @Get('closer/:id')
  getCloser(@Param('id') id: string, @Query('period') period: string) {
    const p = period ?? new Date().toISOString().slice(0, 7)
    return this.service.getCloserKpi(id, p)
  }

  @Get('employee/:id')
  getEmployee(@Param('id') id: string, @Query('period') period: string) {
    const p = period ?? new Date().toISOString().slice(0, 7)
    return this.service.getEmployeeKpi(id, p)
  }

  // Drill-down: records เบื้องหลังตัวเลข KPI
  @Get('employee/:id/activities')
  getActivities(@Param('id') id: string, @Query('period') period: string, @Query('type') type: string, @CurrentUser('id') userId?: string) {
    const p = period ?? new Date().toISOString().slice(0, 7)
    return this.service.getActivities(id, p, type ?? 'visit', userId)
  }

  @Get('agency/:id')
  getAgency(@Param('id') id: string) {
    return this.service.getAgencyKpi(id)
  }

  @Get('me')
  getMe(@CurrentUser() user: RequestUser, @Query('period') period: string) {
    const p = period ?? new Date().toISOString().slice(0, 7)
    return this.service.getEmployeeKpi(user.employeeId ?? '', p)
  }
}
