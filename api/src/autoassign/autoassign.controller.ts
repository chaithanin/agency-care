import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { AutoAssignService, ApplyAssignmentDto } from './autoassign.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Roles('admin', 'closer')
@Controller('auto-assign')
export class AutoAssignController {
  constructor(private service: AutoAssignService) {}

  // propose and history show a non-manager only the agencies they may assign (2026-12-11)
  @Get('propose')
  propose(@CurrentUser() user: RequestUser, @Query('maxPerSales') maxPerSales?: string) {
    return this.service.propose(maxPerSales ? parseInt(maxPerSales, 10) : undefined, user);
  }

  // The closer role reaches these two: for anyone who is not a manager they keep the rules of
  // POST /assignments (assignment/assignment.rules.ts, 2026-12-11), checked before anything is written.
  @Post('apply')
  async apply(@CurrentUser() user: RequestUser, @Body() dto: ApplyAssignmentDto) {
    await this.service.assertMayApply(user, dto);
    return this.service.apply(dto, user?.id);
  }

  @Post('set-exact')
  async setExact(@CurrentUser() user: RequestUser, @Body() dto: { employeeId: string; agencyIds: string[] }) {
    await this.service.assertMaySetExact(user, dto.employeeId, dto.agencyIds ?? []);
    return this.service.setExact(dto.employeeId, dto.agencyIds ?? [], user?.id);
  }

  @Get('history')
  history(@CurrentUser() user: RequestUser, @Query('limit') limit?: string) {
    return this.service.history(limit ? parseInt(limit, 10) : 100, user);
  }

  @Roles('admin', 'manager')
  @Post('yearly-plans')
  generateYearlyPlans(@CurrentUser() user: RequestUser, @Body() body: { year?: number }) {
    const year = body.year ?? new Date().getUTCFullYear() + 1;
    return this.service.generateYearlyPlans(year, user?.id);
  }
}
