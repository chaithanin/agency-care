import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { LocationService } from './location.service';
import { Roles } from '../auth/guards';

@Controller('locations')
export class LocationController {
  constructor(private service: LocationService) {}

  // อ่าน = ทุก role (ใช้ตอน booking)
  @Get()
  list() {
    return this.service.list();
  }

  @Roles('admin', 'super_admin', 'manager', 'closer')
  @Post()
  create(@Body() body: { name: string; type?: string; address?: string; sortOrder?: number }) {
    return this.service.create(body);
  }

  @Roles('admin', 'super_admin', 'manager', 'closer')
  @Patch(':id')
  update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.service.update(id, body);
  }

  @Roles('admin', 'super_admin', 'manager')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.service.remove(id);
  }
}
