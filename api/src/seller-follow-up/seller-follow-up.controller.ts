import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/guards';
import { RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { SellerFollowUpService } from './seller-follow-up.service';

/** The ring of a follow-up. Every route is about the caller's own: the login comes from the token. */
@Controller('seller-follow-ups')
@UseGuards(InternalOnlyGuard)
@InternalSection('Follow-ups')
export class SellerFollowUpController {
  constructor(private readonly svc: SellerFollowUpService) {}

  @Get('ringing')
  ringing(@CurrentUser() user: RequestUser) {
    return this.svc.ringing(user.id);
  }

  @Post(':id/answer')
  answer(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.svc.answer(user.id, id);
  }

  @Post(':id/later')
  later(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() body: { minutes?: number }) {
    return this.svc.later(user.id, id, body?.minutes);
  }
}
