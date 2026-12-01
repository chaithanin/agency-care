import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { AutoAssignService, ApplyAssignmentDto } from './autoassign.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Roles('admin', 'closer')
@Controller('auto-assign')
export class AutoAssignController {
  constructor(private service: AutoAssignService) {}

  @Get('propose')
  propose(@Query('maxPerSales') maxPerSales?: string) {
    return this.service.propose(maxPerSales ? parseInt(maxPerSales, 10) : undefined);
  }

  @Post('apply')
  apply(@CurrentUser() user: RequestUser, @Body() dto: ApplyAssignmentDto) {
    return this.service.apply(dto, user?.id);
  }

  @Post('set-exact')
  setExact(@CurrentUser() user: RequestUser, @Body() dto: { employeeId: string; agencyIds: string[] }) {
    return this.service.setExact(dto.employeeId, dto.agencyIds ?? [], user?.id);
  }

  @Get('history')
  history(@Query('limit') limit?: string) {
    return this.service.history(limit ? parseInt(limit, 10) : 100);
  }

  @Roles('admin', 'manager')
  @Post('yearly-plans')
  generateYearlyPlans(@CurrentUser() user: RequestUser, @Body() body: { year?: number }) {
    const year = body.year ?? new Date().getUTCFullYear() + 1;
    return this.service.generateYearlyPlans(year, user?.id);
  }
}
