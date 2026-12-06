import { Module } from '@nestjs/common';
import { MeetingsController } from './meetings.controller';
import { MeetingsService } from './meetings.service';
import { MeetingRemindersService } from './meeting-reminders.service';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [NotificationModule],
  controllers: [MeetingsController],
  providers: [MeetingsService, MeetingRemindersService],
})
export class MeetingsModule {}
