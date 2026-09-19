import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard, Roles } from '../auth/guards';
import { WorkflowService, WorkflowStep } from './workflow.service';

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

  @Post('instances')
  createInstance(@Req() req: ReqUser, @Body() dto: {
    templateId?: string; name?: string; steps?: WorkflowStep[];
    entityType?: string; entityId?: string; assignedToId: string; assigneeIds?: string[]; agencyId?: string;
  }) {
    return this.svc.createInstance(req.user.id, dto);
  }
}
