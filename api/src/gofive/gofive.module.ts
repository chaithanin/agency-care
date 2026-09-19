import { Module } from '@nestjs/common';
import { GoFiveAuthService } from './oauth2-gofive.service';
import { GoFiveApiClient } from './gofive-api.client';
import { GoFiveSyncService } from './gofive-sync.service';

@Module({
  providers: [GoFiveAuthService, GoFiveApiClient, GoFiveSyncService],
  exports: [GoFiveAuthService, GoFiveApiClient, GoFiveSyncService],
})
export class GoFiveModule {}
