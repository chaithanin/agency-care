import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { StaffScheduleService } from './staff-schedule.service';
import { Roles } from '../auth/guards';
import { CurrentUser } from '../common/current-user.decorator';

@Controller('staff-schedules')
export class StaffScheduleController {
  constructor(private svc: StaffScheduleService) {}

  // อ่านได้ทุกคนที่ล็อกอิน (การซ่อนเมนูควบคุมฝั่ง UI)
  @Get()
  list(@Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.list(from, to);
  }

  // เพิ่ม/แก้/ลบ = Admin (manager ขึ้นไป) เท่านั้น
  @Post()
  @Roles('manager', 'super_admin', 'admin')
  create(@CurrentUser('id') userId: string, @Body() body: any) {
    return this.svc.create(userId, body);
  }

  @Patch(':id')
  @Roles('manager', 'super_admin', 'admin')
  update(@Param('id') id: string, @Body() body: any) {
    return this.svc.update(id, body);
  }

  @Delete(':id')
  @Roles('manager', 'super_admin', 'admin')
  remove(@Param('id') id: string) {
    return this.svc.remove(id);
  }
}
