import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { NotificationService } from './notification.service';
import { NotificationController } from './notification.controller';
import { SmartNotificationService } from './smart-notification.service';
import { LineService } from './line.service';
import { LineContactModule } from '../line-contact/line-contact.module';
import { LineWebhookController } from './line-webhook.controller';
import { TelegramService } from './telegram.service';
import { TelegramWebhookController } from './telegram-webhook.controller';
import { WhatsAppService } from './whatsapp.service';
import { WhatsAppWebhookController } from './whatsapp-webhook.controller';
import { WeComService } from './wecom.service';
import { WeComController } from './wecom.controller';
import { MessagingService } from './messaging.service';
import { PlanEscalationService } from './plan-escalation.service';
import { PrismaService } from '../prisma/prisma.service';
import { LineRichMenuModule } from '../line-rich-menu/line-rich-menu.module';
import { AgencyLineBotService } from './agency-line-bot.service';

@Module({
  imports: [LineContactModule, LineRichMenuModule, JwtModule.register({})],
  controllers: [NotificationController, LineWebhookController, TelegramWebhookController, WhatsAppWebhookController, WeComController],
  providers: [NotificationService, SmartNotificationService, LineService, TelegramService, WhatsAppService, WeComService, MessagingService, PlanEscalationService, PrismaService, AgencyLineBotService],
  exports: [NotificationService, SmartNotificationService, LineService, TelegramService, WhatsAppService, WeComService, MessagingService, PlanEscalationService],
})
export class NotificationModule {}
