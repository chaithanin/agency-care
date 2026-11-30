import { Controller, Get, Query } from '@nestjs/common';
import { LegacyService } from './legacy.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('legacy')
export class LegacyController {
  constructor(private readonly svc: LegacyService) {}

  @Get('summary')
  @Roles('admin', 'manager', 'super_admin', 'closer', 'sales', 'staff', 'read_only')
  summary() { return this.svc.legacySummary(); }

  @Get('records')
  @Roles('admin', 'manager', 'super_admin', 'closer', 'sales', 'staff', 'read_only')
  records(@CurrentUser() user: RequestUser, @Query() q: any) {
    const isManager = ['manager', 'super_admin', 'admin'].includes(user.role ?? user.activeRole ?? '');
    return this.svc.legacyList({ ...q, viewerUserId: user.id, isManager });
  }
}
