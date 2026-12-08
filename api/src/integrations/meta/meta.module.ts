import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { TaskModule } from '../../task/task.module';
import { MetaController } from './meta.controller';
import { MetaConnectionService } from './meta-connection.service';
import { MetaLeadsService } from './meta-leads.service';
import { MetaWhatsAppService } from './meta-whatsapp.service';
import { MetaMessagingService } from './meta-messaging.service';
import { MetaReceivingService } from './meta-receiving.service';
import { MetaWebhookController } from './meta-webhook.controller';
import { InboxIntakeModule } from '../../inbox/inbox-intake.module';
import { META_CREDENTIALS } from './meta.rules';

/** The Meta connection — read only in phase 1 (2026-11-26). AuditService is global. */
@Module({
  imports: [PrismaModule, TaskModule, InboxIntakeModule],
  controllers: [MetaController, MetaWebhookController],
  providers: [MetaConnectionService, MetaLeadsService, MetaWhatsAppService, MetaMessagingService, MetaReceivingService, { provide: META_CREDENTIALS, useExisting: MetaConnectionService }],
  exports: [MetaConnectionService, META_CREDENTIALS, MetaLeadsService, MetaWhatsAppService, MetaMessagingService],
})
export class MetaModule {}
