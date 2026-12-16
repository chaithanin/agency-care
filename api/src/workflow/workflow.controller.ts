import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { ADMIN_ROLES, can } from '../common/role-access';
import { StartWorkflowDto, WorkflowService, WorkflowStep } from './workflow.service';

interface ReqUser { user: { id: string; role?: string | null; activeRole?: string | null } }

/**
 * Workflow templates are kept by management (owner, 2026-11-18: "Workflow templates: managers
 * only"). Creating, changing, deleting a template and "Save as template" need manager / admin /
 * super_admin by EITHER role - the server-wide rule in common/role-access.ts, so a salesperson who
 * also holds manager may, and an admin viewing as sales still may. Listing templates and starting a
 * workflow from one stay open to every signed-in user.
 *
 * Not `@Roles(...)`: RolesGuard reads the permanent role only.
 */
export const TEMPLATE_MANAGER_ROLES = ADMIN_ROLES;
export const TEMPLATE_REFUSED = 'Only a manager or admin can create, change or delete workflow templates';

function assertTemplateManager(user: ReqUser['user'] | undefined) {
  if (!can(user, TEMPLATE_MANAGER_ROLES)) throw new ForbiddenException(TEMPLATE_REFUSED);
}

@Controller('workflows')
@UseGuards(JwtAuthGuard)
export class WorkflowController {
  constructor(private readonly svc: WorkflowService) {}

  // ── Templates ──
  @Get('templates')
  templates(@Query('category') category?: string) {
    return this.svc.listTemplates(category);
  }

  @Post('templates')
  createTemplate(@Req() req: ReqUser, @Body() dto: { name: string; description?: string; category?: string; steps: WorkflowStep[] }) {
    assertTemplateManager(req.user);
    return this.svc.createTemplate(req.user.id, dto);
  }

  @Patch('templates/:id')
  updateTemplate(@Req() req: ReqUser, @Param('id') id: string, @Body() dto: any) {
    assertTemplateManager(req.user);
    return this.svc.updateTemplate(id, dto, req.user.id);
  }

  @Delete('templates/:id')
  deleteTemplate(@Req() req: ReqUser, @Param('id') id: string) {
    assertTemplateManager(req.user);
    return this.svc.deleteTemplate(id, req.user.id);
  }

  // ── Instances ──
  @Get('instances')
  instances(
    @Query('entityType') entityType?: string,
    @Query('entityId') entityId?: string,
    @Query('assignedToId') assignedToId?: string,
    @Query('status') status?: string,
  ) {
    return this.svc.listInstances({ entityType, entityId, assignedToId, status });
  }

  @Get('instances/:id')
  instance(@Param('id') id: string) {
    return this.svc.getInstance(id);
  }

  /** ยกเลิก workflow ที่สร้างผิด — ลบ instance พร้อมงานที่ยังไม่เสร็จของมัน */
  @Roles('admin', 'manager', 'super_admin', 'closer')
  @Delete('instances/:id')
  deleteInstance(@Req() req: ReqUser, @Param('id') id: string) {
    return this.svc.deleteInstance(id, req.user?.id);
  }

  /**
   * Start a workflow. `assigneeIds` are the staff tagged to follow it (Employee ids); `assignedToId`
   * is optional now and defaults to the first of them. Same guard as before: any signed-in user.
   * The account goes along for a main task: acting as sales, its sub-tasks may only be your own
   * (owner, 2026-12-16 - the rule of every task).
   */
  @Post('instances')
  createInstance(@Req() req: ReqUser, @Body() dto: StartWorkflowDto) {
    return this.svc.createInstance(req.user.id, dto, req.user);
  }

  /** Keep a workflow's steps (ad-hoc or from a template) as a new reusable template. Management only. */
  @Post('instances/:id/save-as-template')
  saveAsTemplate(@Req() req: ReqUser, @Param('id') id: string, @Body() dto: { name?: string; description?: string; category?: string }) {
    assertTemplateManager(req.user);
    return this.svc.saveInstanceAsTemplate(req.user.id, id, dto ?? {});
  }
}
