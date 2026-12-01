import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { LeaveService } from './leave.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { can, ADMIN_OR_CLOSER_ROLES } from '../common/role-access';

@Controller('leave')
export class LeaveController {
  constructor(private service: LeaveService) {}

  // พนักงานส่งใบลา (employee เท่านั้น — ต้องมี employee profile)
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: any) {
    const employeeId = user.employeeId;
    if (!employeeId) throw new Error('No employee profile linked to this account');
    return this.service.create(employeeId, body, user.id);
  }

  // ดูรายการใบลา — manager เห็นทั้งหมด, sales เห็นของตัวเอง
  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('status') status?: string,
    @Query('month') month?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    // `manager` was missing from this list entirely, so a manager could never see the team's
    // leave - and reading activeRole alone refused anyone whose switcher sat at sales.
    const isManager = can(user, ADMIN_OR_CLOSER_ROLES);
    return this.service.list({
      employeeId: isManager ? employeeId : user.employeeId,
      status,
      month,
    }, user);
  }

  /**
   * Leave History (owner, 2026-10-30) — the tab that has only ever shown a load error, because
   * this route did not exist while the page called it.
   *
   * Scoped by the SAME rule as the list above, deliberately reusing `isManager` rather than
   * stating a second one: a manager sees whoever they ask for, anyone else sees themselves and
   * cannot widen it by passing `employeeId`. Two rules deciding one thing is how this project has
   * produced its access bugs before.
   *
   * Not `@Roles(...)` like `summary` below — a salesperson may read their own leave history, and
   * the scoping is what keeps it theirs.
   */
  @Get('history')
  history(
    @CurrentUser() user: RequestUser,
    @Query('employeeId') employeeId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('leaveType') leaveType?: string,
  ) {
    const isManager = can(user, ADMIN_OR_CLOSER_ROLES);
    return this.service.history({
      employeeId: isManager ? employeeId : user.employeeId,
      dateFrom,
      dateTo,
      leaveType,
    });
  }

  // สรุปการลาของเดือน (approved only)
  @Roles('admin', 'super_admin', 'closer')
  @Get('summary')
  summary(@Query('month') month: string) {
    return this.service.summary(month || new Date().toISOString().slice(0, 7));
  }

  /**
   * Approve / reject. No @Roles on purpose (owner, 2026-12-01): who may decide is ONE rule,
   * leave-approval.rules.ts, applied in LeaveService.approve / reject before anything is written -
   * the same call the Approval Center and the leave's task make. A @Roles here was a second rule:
   * RolesGuard reads the permanent role only, and through ROLE_IMPLIES it let a manager in as a
   * "closer" while the Approval Center refused the same manager. It also could not say "not your
   * own leave" or "a manager's leave goes to another manager".
   */
  @Patch(':id/approve')
  approve(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.service.approve(id, user);
  }

  @Patch(':id/reject')
  reject(@Param('id') id: string, @CurrentUser() user: RequestUser, @Body() body: { reason?: string }) {
    return this.service.reject(id, user, body.reason);
  }

  // ยกเลิก (เฉพาะเจ้าของใบลา)
  @Patch(':id/cancel')
  cancel(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.service.cancel(id, user.employeeId ?? '', user.id);
  }
}
