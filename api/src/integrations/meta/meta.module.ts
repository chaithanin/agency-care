import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { TaskModule } from '../../task/task.module';
import { MetaController } from './meta.controller';
import { MetaConnectionService } from './meta-connection.service';
import { MetaLeadsService } from './meta-leads.service';
import { MetaWhatsAppService } from './meta-whatsapp.service';
import { MetaWebhookController } from './meta-webhook.controller';
import { META_CREDENTIALS } from './meta.rules';

/** The Meta connection — read only in phase 1 (2026-11-26). AuditService is global. */
@Module({
  imports: [PrismaModule, TaskModule],
  controllers: [MetaController, MetaWebhookController],
  providers: [MetaConnectionService, MetaLeadsService, MetaWhatsAppService, { provide: META_CREDENTIALS, useExisting: MetaConnectionService }],
  exports: [MetaConnectionService, META_CREDENTIALS, MetaLeadsService],
})
export class MetaModule {}
