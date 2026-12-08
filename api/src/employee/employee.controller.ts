import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { EmployeeService } from './employee.service';
import { CreateEmployeeDto, UpdateEmployeeDto } from './dto/employee.dto';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { LOGIN_EDITORS, isLoginEditor } from '../people/login-editors';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';

@Roles('admin', 'closer')
@Controller('employees')
export class EmployeeController {
  constructor(private service: EmployeeService) {}

  @Get()
  list(@Query('position') position?: string) {
    return this.service.list(position);
  }

  /**
   * Minimal id/name/code roster for name resolution + assignment pickers.
   *
   * `@Roles()` (empty) overrides the class-level admin/closer restriction → any authenticated user.
   * `position` narrows the roster ('closer', or 'sales,closer'); it adds a filter, not a field, so
   * this still returns nothing but names and codes.
   */
  @Get('options')
  @Roles()
  options(@Query('position') position?: string) {
    return this.service.options(position);
  }

  /**
   * Whole groups of staff (department, team, position, management, the sales team) as employee ids,
   * for "add a whole group" on meetings and tasks. Any signed-in STAFF account - `@Roles()` lifts the
   * class's admin/closer rule - but never an external agency login: it says who is in which group.
   */
  @Get('groups')
  @Roles()
  @UseGuards(InternalOnlyGuard)
  @InternalSection('Staff groups')
  groups() {
    return this.service.groups();
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.service.get(id);
  }

  /** งานของ seller คนนี้ — วันนี้ เมื่อวาน แผนต่อไป และประวัติ */
  @Get(':id/activity')
  activity(@Param('id') id: string, @Query('from') from?: string, @Query('to') to?: string, @CurrentUser('id') userId?: string) {
    return this.service.activity(id, { from, to }, userId);
  }

  @Post()
  create(@Body() dto: CreateEmployeeDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: UpdateEmployeeDto) {
    // the login email and which account is linked are the LOGIN side: the same people as the one staff
    // page allows (review, 2026-11-27 — this older route let a closer change both)
    if ((dto.email !== undefined || dto.userId !== undefined) && !isLoginEditor(user)) {
      throw new ForbiddenException(`Only ${LOGIN_EDITORS.join(', ')} can change the login account`);
    }
    return this.service.update(id, dto, user.id);
  }

  @Patch(':id/active')
  setActive(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: { isActive: boolean },
  ) {
    return this.service.setActive(id, dto.isActive, user.id);
  }

  @Post(':id/release-agencies')
  releaseAgencies(@Param('id') id: string) {
    return this.service.releaseAgencies(id);
  }

  // Agencies previously released from this employee (isActive=false) — for the recovery view.
  @Get(':id/released-agencies')
  releasedAgencies(@Param('id') id: string) {
    return this.service.releasedAgencies(id);
  }

  // Restore released agencies back to this employee (skips any now assigned to someone else).
  @Post(':id/restore-agencies')
  restoreAgencies(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: { agencyIds?: string[] },
  ) {
    return this.service.restoreAgencies(id, dto?.agencyIds, user.id);
  }

  @Delete(':id')
  delete(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.delete(id, user.id);
  }
}
