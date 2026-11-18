import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { StartWorkflowDto, WorkflowService, WorkflowStep } from './workflow.service';

interface ReqUser { user: { id: string } }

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
    return this.svc.createTemplate(req.user.id, dto);
  }

  @Patch('templates/:id')
  updateTemplate(@Param('id') id: string, @Body() dto: any) {
    return this.svc.updateTemplate(id, dto);
  }

  @Delete('templates/:id')
  deleteTemplate(@Param('id') id: string) {
    return this.svc.deleteTemplate(id);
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
  deleteInstance(@Param('id') id: string) {
    return this.svc.deleteInstance(id);
  }

  /**
   * Start a workflow. `assigneeIds` are the staff tagged to follow it (Employee ids); `assignedToId`
   * is optional now and defaults to the first of them. Same guard as before: any signed-in user.
   */
  @Post('instances')
  createInstance(@Req() req: ReqUser, @Body() dto: StartWorkflowDto) {
    return this.svc.createInstance(req.user.id, dto);
  }

  /** Keep a workflow's steps (ad-hoc or from a template) as a new reusable template. */
  @Post('instances/:id/save-as-template')
  saveAsTemplate(@Req() req: ReqUser, @Param('id') id: string, @Body() dto: { name?: string; description?: string; category?: string }) {
    return this.svc.saveInstanceAsTemplate(req.user.id, id, dto ?? {});
  }
}
