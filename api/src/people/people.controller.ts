import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { PeopleService, type CreateEmployeeDto } from './people.service';
import { EmployeeBodyDto, MasterItemDto, RoleMigrationApplyDto } from './people.dto';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('people')
export class PeopleController {
  constructor(private svc: PeopleService) {}

  // ── ตัวเลือกสำหรับฟอร์ม ────────────────────────────────────────────────
  @Get('form-options')
  formOptions() {
    return this.svc.formOptions();
  }

  @Get('departments')
  departments() { return this.svc.listDepartments(); }

  @Get('positions')
  positions(@Query('departmentId') departmentId?: string) { return this.svc.listPositions(departmentId); }

  @Get('zones')
  zones() { return this.svc.listZones(); }

  @Get('teams')
  teams() { return this.svc.listTeams(); }

  @Get('employees')
  employees() { return this.svc.listEmployees(); }

  // ── System Role ────────────────────────────────────────────────────────
  @Get('roles')
  roles() { return this.svc.roleSummary(); }

  @Roles('manager', 'super_admin', 'admin')
  @Get('role-migration/preview')
  migrationPreview() { return this.svc.roleMigrationPreview(); }

  @Roles('super_admin', 'admin')
  @Post('role-migration/apply')
  applyMigration(@CurrentUser() user: RequestUser, @Body() body: RoleMigrationApplyDto) {
    return this.svc.applyRoleMigration(user, body ?? {});
  }

  // ── แก้ master data — Admin ขึ้นไป ─────────────────────────────────────
  @Roles('manager', 'super_admin', 'admin')
  @Post('departments')
  createDept(@Body() body: MasterItemDto) { return this.svc.createDepartment(body); }

  @Roles('manager', 'super_admin', 'admin')
  @Patch('departments/:id')
  updateDept(@Param('id') id: string, @Body() body: MasterItemDto) { return this.svc.updateDepartment(id, body); }

  @Roles('manager', 'super_admin', 'admin')
  @Delete('departments/:id')
  removeDept(@Param('id') id: string) { return this.svc.removeMaster('department', id); }

  @Roles('manager', 'super_admin', 'admin')
  @Post('positions')
  createPos(@Body() body: MasterItemDto) { return this.svc.createPosition(body); }

  @Roles('manager', 'super_admin', 'admin')
  @Patch('positions/:id')
  updatePos(@Param('id') id: string, @Body() body: MasterItemDto) { return this.svc.updatePosition(id, body); }

  @Roles('manager', 'super_admin', 'admin')
  @Delete('positions/:id')
  removePos(@Param('id') id: string) { return this.svc.removeMaster('position', id); }

  @Roles('manager', 'super_admin', 'admin')
  @Post('zones')
  createZone(@Body() body: MasterItemDto) { return this.svc.createZone(body); }

  @Roles('manager', 'super_admin', 'admin')
  @Patch('zones/:id')
  updateZone(@Param('id') id: string, @Body() body: MasterItemDto) { return this.svc.updateZone(id, body); }

  @Roles('manager', 'super_admin', 'admin')
  @Delete('zones/:id')
  removeZone(@Param('id') id: string) { return this.svc.removeMaster('zone', id); }

  // ── สร้าง/แก้ พนักงาน (User + Employee พร้อมกัน) ───────────────────────
  @Roles('manager', 'super_admin', 'admin')
  @Post('employees')
  createEmployee(@CurrentUser() user: RequestUser, @Body() body: EmployeeBodyDto) {
    // the service checks the required fields itself and answers with a `missing` list the form uses
    return this.svc.createEmployee(user, body as CreateEmployeeDto);
  }

  // closers could edit staff on the Employees page and still can; the RIGHTS side (login, roles,
  // department) is checked in the service against the permanent role — people/login-editors.ts
  @Roles('manager', 'super_admin', 'admin', 'closer')
  @Patch('employees/:id')
  updateEmployee(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: EmployeeBodyDto) {
    return this.svc.updateEmployeeProfile(user, id, body);
  }
}
