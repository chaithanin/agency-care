import { Module } from '@nestjs/common';
import { HomeController } from './home.controller';
import { HomeService } from './home.service';
import { PerformanceWeekService } from './performance-week.service';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';
import { RealtimeModule } from '../realtime/realtime.module';

@Module({
  // NotificationModule: the bell entry when somebody comments on your activity.
  // RealtimeModule: so an open dialog shows a new comment without a refresh.
  imports: [PrismaModule, NotificationModule, RealtimeModule],
  controllers: [HomeController],
  providers: [HomeService, PerformanceWeekService],
  // the search box's agent reads "Your Performance This Week" through the same service
  exports: [PerformanceWeekService],
})
export class HomeModule {}
