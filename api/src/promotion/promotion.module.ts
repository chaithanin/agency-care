import { Module } from '@nestjs/common';
import { PromotionController } from './promotion.controller';
import { PromotionService } from './promotion.service';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [NotificationModule], // NotificationService / MessagingService / LineService
  controllers: [PromotionController],
  providers: [PromotionService],
})
export class PromotionModule {}
