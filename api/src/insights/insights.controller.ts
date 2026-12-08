import { Controller, Get, Param, Query } from '@nestjs/common';
import { InsightsService } from './insights.service';
import { Roles } from '../auth/guards';
import { CurrentUser } from '../common/current-user.decorator';

// สถิติ seller แบบ deterministic (คนละอันกับ /analytics ที่ใช้ AI)
@Roles('admin', 'super_admin', 'manager', 'closer')
@Controller('insights')
export class InsightsController {
  constructor(private service: InsightsService) {}

  // ตาราง insights ของ seller ทุกคน
  @Get('sellers')
  sellers(@Query('period') period?: string) {
    return this.service.sellers(period);
  }

  // รายละเอียด seller คนเดียว — งานวันนี้ + ตารางติดตาม
  @Get('seller/:employeeId')
  seller(@Param('employeeId') employeeId: string, @Query('period') period?: string, @CurrentUser('id') userId?: string) {
    return this.service.seller(employeeId, period, userId);
  }
}
