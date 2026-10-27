import { Body, Controller, ForbiddenException, Get, NotFoundException, Post, UseGuards } from '@nestjs/common';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { Cron } from '@nestjs/schedule';
import { AssistantService } from './assistant.service';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { CatchCron } from '../common/catch-cron';

class AskDto {
  @IsString()
  @MinLength(2)
  @MaxLength(500)   // a question, not a document: the reference is what carries the knowledge
  question!: string;
}

/**
 * The employee assistant's routes.
 *
 * Three fences, in the order they are checked:
 *
 *   1. `@Roles` — administrators only at first release, exactly as the owner set it. The other
 *      seven internal roles get 403 until he widens it, and widening it is this decorator.
 *   2. `InternalOnlyGuard` — an external `agency_user` is refused whatever their role. It only ever
 *      refuses, so adding it cannot widen anyone's access.
 *   3. The feature flag — off means 404, not an empty page, so the feature is not discoverable
 *      while it is switched off.
 */
@Roles('admin', 'super_admin', 'manager')
@UseGuards(InternalOnlyGuard)
@InternalSection('The assistant')
@Controller('assistant')
export class AssistantController {
  constructor(private svc: AssistantService) {}

  /** Off means the route does not exist, rather than existing and refusing. */
  private assertOn() {
    if (!this.svc.enabled()) throw new NotFoundException();
  }

  @Post('ask')
  async ask(@CurrentUser() user: RequestUser, @Body() dto: AskDto) {
    this.assertOn();
    if (!user?.id) throw new ForbiddenException();
    return this.svc.ask(dto.question, user.id);
  }

  @Get('usage')
  async usage() {
    this.assertOn();
    return this.svc.usage();
  }

  /**
   * The 90-day retention sweep. 03:20 Bangkok, when nobody is using the application.
   *
   * `@CatchCron` because a scheduled job that throws in this project has twice disappeared without
   * a trace; the service logs the number it deleted, including zero.
   */
  @Cron('20 20 * * *')   // 20:20 UTC = 03:20 Bangkok
  @CatchCron()
  async sweep() {
    if (!this.svc.enabled()) return;
    await this.svc.sweepOldQuestions();
  }
}
