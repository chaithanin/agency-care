import { Module } from '@nestjs/common';
import { RegulationController } from './regulation.controller';
import { RegulationService } from './regulation.service';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [NotificationModule], // NotificationService / MessagingService / LineService
  controllers: [RegulationController],
  providers: [RegulationService],
})
export class RegulationModule {}
