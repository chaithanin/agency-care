import {
  Body, Controller, Delete, Get, Optional, Param, Patch, Post,
} from '@nestjs/common';
import { Roles } from '../auth/guards';
import { CurrentUser } from '../common/current-user.decorator';
import { RequestUser } from '../common/current-user.decorator';
import { AuditService } from '../audit/audit.service';
import { AssignmentPlanService } from './assignment-plan.service';
import { ApprovePlanDto, GeneratePlanDto, SaveVersionDto, SubmitPlanDto } from './assignment-plan.dto';

/** Plain values from a service result, for the audit row - counts and labels, never item lists. */
const pick = (r: unknown, keys: string[]): Record<string, unknown> => {
  const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
  return Object.fromEntries(keys.filter((k) => o[k] !== undefined && typeof o[k] !== 'object').map((k) => [k, o[k]]));
};

@Controller('assignment-plans')
@Roles('admin', 'closer')
export class AssignmentPlanController {
  constructor(
    private svc: AssignmentPlanService,
    // History drawer (owner, 2026-12-01). Optional so a bare test can build the controller.
    @Optional() private audit?: AuditService,
  ) {}

  /**
   * One History row per plan action, written only AFTER the service succeeded (a refused or failed
   * step leaves no row) and never awaited. Every write of this module comes through these routes,
   * so the controller is where each one is seen once. Status moves are deterministic per action
   * (draft -> pending_approval -> approved -> published), so the row states them.
   */
  private async logged<T>(
    user: RequestUser, action: 'create' | 'update' | 'delete' | 'approve', id: string | undefined,
    meta: (r: T) => Record<string, unknown>, run: Promise<T>,
  ): Promise<T> {
    const res = await run;
    if (user?.id) {
      let m: Record<string, unknown> = {};
      try { m = meta(res); } catch { /* a description must never fail the write */ }
      void this.audit?.log(user.id, action, 'assignment_plan', id ?? ((res as { id?: string })?.id), m)?.catch(() => {});
    }
    return res;
  }

  @Post('generate')
  generate(@CurrentUser() user: RequestUser, @Body() dto: GeneratePlanDto) {
    return this.logged(user, 'create', undefined, (r) => ({
      after: { title: (r as { title?: string })?.title ?? dto.title ?? `Monthly plan ${dto.period}`, period: dto.period, status: 'draft' },
    }), this.svc.generate(user, dto));
  }

  // สร้าง visit plan รายเดือนจาก AgencyAssignment ที่ active โดยตรง (ตาม ownership จริง)
  @Post('from-assignments')
  fromAssignments(
    @CurrentUser() user: RequestUser,
    @Body() dto: { period: string; employeeIds?: string[] },
  ) {
    return this.logged(user, 'create', undefined, (r) => ({
      via: 'from_assignments', ...pick(r, ['period', 'visitPlansCreated', 'employees']),
    }), this.svc.generateFromAssignments(user, dto.period, dto.employeeIds));
  }

  @Get()
  list() {
    return this.svc.list();
  }

  @Get(':id')
  getById(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.getById(user, id);
  }

  @Patch(':id/save-version')
  saveVersion(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: SaveVersionDto,
  ) {
    return this.logged(user, 'update', id, () => ({
      note: `new version saved${dto.note ? `: ${dto.note}` : ''}`, items: dto.items?.length ?? 0,
    }), this.svc.saveVersion(user, id, dto));
  }

  @Patch(':id/submit')
  submit(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: SubmitPlanDto,
  ) {
    return this.logged(user, 'update', id, () => ({
      changes: ['status'], before: { status: 'draft' }, after: { status: 'pending_approval' },
    }), this.svc.submit(user, id, dto));
  }

  @Patch(':id/approve')
  approve(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: ApprovePlanDto,
  ) {
    return this.logged(user, 'approve', id, () => ({
      changes: ['status'], before: { status: 'pending_approval' }, after: { status: 'approved' },
    }), this.svc.approve(user, id, dto));
  }

  @Patch(':id/publish')
  publish(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.logged(user, 'update', id, (r) => ({
      changes: ['status'], before: { status: 'approved' }, after: { status: 'published' },
      ...pick(r, ['applied', 'visitPlansCreated']),
    }), this.svc.publish(user, id));
  }

  @Post(':id/create-tasks')
  createTasks(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.logged(user, 'update', id, (r) => ({
      note: 'visit tasks created', ...pick(r, ['tasksCreated', 'existingTaskCount']),
    }), this.svc.createTasksForPlan(user, id));
  }

  @Delete(':id/delete-tasks')
  deleteTasks(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.logged(user, 'update', id, (r) => ({
      note: 'visit tasks deleted', ...pick(r, ['tasksDeleted']),
    }), this.svc.deleteTasksForPlan(user, id));
  }

  @Post(':id/rollback/:versionId')
  rollback(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Param('versionId') versionId: string,
  ) {
    return this.logged(user, 'update', id, () => ({ note: 'rolled back to an earlier version', versionId }),
      this.svc.rollback(user, id, versionId));
  }

  @Delete(':id')
  delete(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.logged(user, 'delete', id, (r) => ({
      ...pick(r, ['period', 'visitPlansDeleted', 'tasksDeleted', 'assignmentsReleased']),
    }), this.svc.delete(user, id));
  }
}
