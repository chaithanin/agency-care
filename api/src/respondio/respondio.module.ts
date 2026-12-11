import { Module } from '@nestjs/common';
import { RespondIoController } from './respondio.controller';
import { RespondIoWebhookController } from './respondio-webhook.controller';
import { RespondIoService } from './respondio.service';
import { RespondIoSyncService } from './respondio-sync.service';
import { RespondIoClient } from './respondio.client';
import { OnlineArrivalModule } from '../online-sale/online-arrival';

@Module({
  imports: [OnlineArrivalModule],
  // the webhook first: its one route is public, and no route of the other controller may take it
  controllers: [RespondIoWebhookController, RespondIoController],
  providers: [RespondIoService, RespondIoSyncService, RespondIoClient],
})
export class RespondIoModule {}
