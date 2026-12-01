import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ProjectService } from './project.service';
import { CurrentUser, Roles } from '../auth/guards';

// อ่าน = ทุก role (เซลต้องใช้ตอนส่งสื่อ/pitch), เขียน = admin/closer
@Controller('projects')
export class ProjectController {
  constructor(private service: ProjectService) {}

  // อ่านได้ทุก role ที่ล็อกอิน — marketing/hr ต้องใช้ตอนผูกโปรโมชันกับโครงการด้วย
  @Roles('admin', 'super_admin', 'manager', 'closer', 'sales', 'marketing', 'hr')
  @Get()
  list(@Query('q') q?: string) {
    return this.service.list(q);
  }

  @Roles('admin', 'closer')
  @Post()
  create(@Body() body: Record<string, unknown>, @CurrentUser('id') userId?: string) {
    return this.service.create(body, userId);
  }

  @Roles('admin', 'closer')
  @Patch(':id')
  update(@Param('id') id: string, @Body() body: Record<string, unknown>, @CurrentUser('id') userId?: string) {
    return this.service.update(id, body, userId);
  }

  @Roles('admin', 'closer')
  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser('id') userId?: string) {
    return this.service.remove(id, userId);
  }
}
