/**
 * The CTN Booking integration.
 *
 * Exports `CtnOutboxService` so the agency module can enqueue an event when an
 * agency changes, without a circular dependency: agency depends on integration,
 * not the other way round.
 */

import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';
import { IntegrationConfig } from './integration.config';
import { CtnOutboxService } from './ctn-outbox.service';
import { CtnInboundService } from './ctn-inbound.service';
import { CtnSsoService } from './ctn-sso.service';
import { IntegrationController } from './integration.controller';

@Module({
  imports: [PrismaModule, NotificationModule, JwtModule.register({})],
  controllers: [IntegrationController],
  providers: [IntegrationConfig, CtnOutboxService, CtnInboundService, CtnSsoService],
  exports: [CtnOutboxService],
})
export class IntegrationModule {}
