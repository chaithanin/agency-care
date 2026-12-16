import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { AgencyOnboardingService } from './agency-onboarding.service';
import { OnboardingChecklistService } from './onboarding-checklist.service';

/**
 * The Onboarding checklist topics (owner, 2026-12-15, #44). A path of its own rather than under
 * `/agency-onboarding`, where `:agencyId` would catch it. Who may change them is checked in the service
 * (`editChecklist`: managers and admins), from the same actor the onboarding routes use.
 */
@UseGuards(JwtAuthGuard)
@Controller('onboarding-checklist')
export class OnboardingChecklistController {
  constructor(
    private readonly svc: OnboardingChecklistService,
    private readonly onboarding: AgencyOnboardingService,
  ) {}

  @Get()
  async list(@CurrentUser() user: RequestUser) {
    return this.svc.list(await this.onboarding.actorOf(user));
  }

  @Post()
  async create(@CurrentUser() user: RequestUser, @Body() body: Record<string, unknown>) {
    return this.svc.create(await this.onboarding.actorOf(user), body ?? {});
  }

  /** One phase's topics in a new order. */
  @Post('order')
  async reorder(@CurrentUser() user: RequestUser, @Body() body: { phase?: number; ids?: string[] }) {
    return this.svc.reorder(await this.onboarding.actorOf(user), body?.phase, body?.ids);
  }

  /** Rename, move to another phase or section, make required or not, retire or restore. */
  @Patch(':id')
  async update(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.svc.update(await this.onboarding.actorOf(user), id, body ?? {});
  }
}
