import { Module } from '@nestjs/common';
import { AdvertisingService } from './advertising.service';
import { AdvertisingController } from './advertising.controller';
import { NotificationModule } from '../notification/notification.module';
import { AgencyRequestTaskModule } from '../agency-request-task/agency-request-task.module';

@Module({
  imports: [NotificationModule, AgencyRequestTaskModule],
  providers: [AdvertisingService],
  controllers: [AdvertisingController],
})
export class AdvertisingModule {}
