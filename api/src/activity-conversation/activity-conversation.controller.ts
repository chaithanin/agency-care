import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ActivityConversationService } from './activity-conversation.service';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';

@Controller('activity-conversations')
export class ActivityConversationController {
  constructor(private svc: ActivityConversationService) {}

  // all versions for an activity (mark) — manager/admin & sales can view any version
  @Get()
  list(@Query('activityId') activityId: string) {
    return this.svc.list(activityId);
  }

  // create a new version (V1 first time, then V2, V3, ...) — never edits an old version
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() body: any) {
    return this.svc.createVersion(user, body);
  }
}
