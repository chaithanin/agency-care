import { Module } from '@nestjs/common';
import { ApprovalsController } from './approvals.controller';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [NotificationModule],
  controllers: [ApprovalsController],
  providers: [],
})
export class ApprovalsModule {}
