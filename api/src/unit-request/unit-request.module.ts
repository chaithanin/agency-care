import { Module } from '@nestjs/common';
import { UnitRequestController } from './unit-request.controller';
import { UnitRequestService } from './unit-request.service';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [NotificationModule],
  controllers: [UnitRequestController],
  providers: [UnitRequestService],
})
export class UnitRequestModule {}
