import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { MeetingFeedService } from './meeting-feed.service';
import type { MeetingQuery } from './meeting-search';

/**
 * The Meetings side of Company News. No `@Roles`: the service decides from the person's role,
 * position and staff record whose meetings they get. Registered before MeetingsController, whose
 * `:id` would otherwise take "feed" for a meeting.
 */
@Controller('meetings/feed')
export class MeetingFeedController {
  constructor(private readonly svc: MeetingFeedService) {}

  @Get()
  feed(@CurrentUser() user: RequestUser, @Query() q: MeetingQuery & { page?: string; pageSize?: string }) {
    return this.svc.feed(user, q);
  }
}
