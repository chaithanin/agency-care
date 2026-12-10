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

  /** Everybody for a manager; a team leader's team; otherwise only the reader (owner, 2026-12-10). */
  @Get('team')
  async getTeam(@CurrentUser() user: RequestUser, @Query('period') period: string, @Query('teamId') teamId?: string) {
    const p = period ?? new Date().toISOString().slice(0, 7)
    return this.service.getTeamKpi(p, teamId, await this.service.peopleFor(user))
  }

  @Roles('admin', 'closer')
  @Get('closer/:id')
  async getCloser(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query('period') period: string) {
    const p = period ?? new Date().toISOString().slice(0, 7)
    await this.service.assertMayView(user, id)
    return this.service.getCloserKpi(id, p)
  }

  // Self, a team leader's team, or anybody for a manager (owner, 2026-12-10)
  @Get('employee/:id')
  async getEmployee(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query('period') period: string) {
    const p = period ?? new Date().toISOString().slice(0, 7)
    await this.service.assertMayView(user, id)
    return this.service.getEmployeeKpi(id, p)
  }

  // Drill-down: records เบื้องหลังตัวเลข KPI — the same people as above; a 403 says why, so the
  // dialog shows a reason instead of an empty list that reads as "did nothing"
  @Get('employee/:id/activities')
  async getActivities(@CurrentUser() user: RequestUser, @Param('id') id: string, @Query('period') period: string, @Query('type') type: string) {
    const p = period ?? new Date().toISOString().slice(0, 7)
    await this.service.assertMayView(user, id)
    return this.service.getActivities(id, p, type ?? 'visit', user.id)
  }

  // An agency in the reader's sight only: their own, their deals', their team's if they lead one
  @Get('agency/:id')
  async getAgency(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    await this.service.assertAgency(user, id)
    return this.service.getAgencyKpi(id)
  }

  @Get('me')
  getMe(@CurrentUser() user: RequestUser, @Query('period') period: string) {
    const p = period ?? new Date().toISOString().slice(0, 7)
    return this.service.getEmployeeKpi(user.employeeId ?? '', p)
  }
}
