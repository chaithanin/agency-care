import { Controller, Get } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { ToMeService } from './to-me.service';

/**
 * To me, for everybody signed in: each person sees only what was sent to them. The red count also
 * comes with the bell's GET /notifications/my/unread-count, so nothing polls this.
 */
@Controller('to-me')
export class ToMeController {
  constructor(private readonly svc: ToMeService) {}

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.svc.list(user);
  }
}
