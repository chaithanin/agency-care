import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { OnboardingService } from './onboarding.service';
import { Roles } from '../auth/guards';
import { CurrentUser } from '../common/current-user.decorator';

@Controller()
export class OnboardingController {
  constructor(private service: OnboardingService) {}

  // dashboard ผู้จัดการ — รายการ onboarding ทั้งหมด
  @Roles('admin', 'closer')
  @Get('onboardings')
  list(@Query('status') status?: string) {
    return this.service.list(status);
  }

  @Get('agencies/:id/onboarding')
  get(@Param('id') id: string) {
    return this.service.get(id);
  }

  @Roles('admin', 'closer')
  @Post('agencies/:id/onboarding')
  start(@Param('id') id: string, @Body('employeeId') employeeId: string, @CurrentUser('id') userId: string) {
    return this.service.start(id, employeeId, userId);
  }

  @Patch('agencies/:id/onboarding/item')
  toggle(@Param('id') id: string, @Body() body: { key: string; done: boolean }, @CurrentUser('id') userId: string) {
    return this.service.toggleItem(id, body.key, body.done, userId);
  }
}
