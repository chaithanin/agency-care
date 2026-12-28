import { Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../auth/guards';
import { RequestUser } from '../common/current-user.decorator';
import { InternalOnlyGuard, InternalSection } from '../common/internal-only.guard';
import { SalesSupportService } from './sales-support.service';

/**
 * The inquiries agencies asked for in Booking (sales-support.rules.ts), for the app's banner and ring.
 * Both routes are about the caller's own tasks: the login comes from the token. Staff only - an agency
 * account is refused by the global default-deny and by the guard here.
 */
@Controller('sales-support')
@UseGuards(InternalOnlyGuard)
@InternalSection('Sales support')
export class SalesSupportController {
  constructor(private readonly svc: SalesSupportService) {}

  /** Waiting for me: I hold a task of it and nobody has taken it. The web client asks every 15 seconds. */
  @Get('pending')
  pending(@CurrentUser() user: RequestUser) {
    return this.svc.pending(user.id);
  }

  /** Take inquiry: start my task of it. Every task and permission rule of the task service applies. */
  @Post(':requestId/take')
  take(@CurrentUser() user: RequestUser, @Param('requestId') requestId: string) {
    return this.svc.take(user, requestId);
  }
}
