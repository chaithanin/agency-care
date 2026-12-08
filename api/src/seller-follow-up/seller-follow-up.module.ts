import { Module } from '@nestjs/common';
import { NotificationModule } from '../notification/notification.module';
import { SellerFollowUpController } from './seller-follow-up.controller';
import { SellerFollowUpService } from './seller-follow-up.service';

/** Imported by the modules whose reports end with a follow-up (visit, office-visit) and by task. */
@Module({
  imports: [NotificationModule],
  controllers: [SellerFollowUpController],
  providers: [SellerFollowUpService],
  exports: [SellerFollowUpService],
})
export class SellerFollowUpModule {}
