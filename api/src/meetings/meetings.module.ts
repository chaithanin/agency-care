import { Module } from '@nestjs/common';
import { MeetingsController } from './meetings.controller';
import { MeetingsService } from './meetings.service';
import { MeetingFeedController } from './meeting-feed.controller';
import { MeetingFeedService } from './meeting-feed.service';
import { MeetingRemindersService } from './meeting-reminders.service';
import { AttachmentsModule } from '../attachments/attachments.module';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [NotificationModule, AttachmentsModule],
  // the feed first: `meetings/:id` of the second would take "feed" for an id
  controllers: [MeetingFeedController, MeetingsController],
  providers: [MeetingsService, MeetingRemindersService, MeetingFeedService],
})
export class MeetingsModule {}
