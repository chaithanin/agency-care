import { Module } from '@nestjs/common';
import { AgencyService } from './agency.service';
import { AgencyController } from './agency.controller';
import { AgencyScoreService } from './agency-score.service';
import { NotificationModule } from '../notification/notification.module';
import { StorageModule } from '../storage/storage.module';
import { IntegrationModule } from '../integration/integration.module';
import { LineRichMenuModule } from '../line-rich-menu/line-rich-menu.module';

@Module({
  imports: [NotificationModule, StorageModule, IntegrationModule, LineRichMenuModule],
  controllers: [AgencyController],
  providers: [AgencyService, AgencyScoreService],
  exports: [AgencyService, AgencyScoreService],
})
export class AgencyModule {}
