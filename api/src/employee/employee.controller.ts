import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { EmployeeService } from './employee.service';
import { CreateEmployeeDto, UpdateEmployeeDto } from './dto/employee.dto';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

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

  @Get(':id')
  get(@Param('id') id: string) {
    return this.service.get(id);
  }

  /** งานของ seller คนนี้ — วันนี้ เมื่อวาน แผนต่อไป และประวัติ */
  @Get(':id/activity')
  activity(@Param('id') id: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.service.activity(id, { from, to });
  }

  @Post()
  create(@Body() dto: CreateEmployeeDto) {
    return this.service.create(dto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateEmployeeDto) {
    return this.service.update(id, dto);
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
