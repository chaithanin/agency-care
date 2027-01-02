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
import { LineRichMenuModule } from '../line-rich-menu/line-rich-menu.module';
import { AgencyLineBotService } from './agency-line-bot.service';
import { AgencyOnboardingModule } from '../agency-onboarding/agency-onboarding.module';
import { InboxIntakeModule } from '../inbox/inbox-intake.module';
import { LineAccountModule } from '../line-account/line-account.module';
import { LineOaWebhookController } from './line-oa-webhook.controller';
import { ToMeModule } from '../to-me/to-me.module';
import { HeldDigestService } from './held-digest.service';

// AgencyOnboardingModule: the 09:00 reminder reads the Onboarding page's own list. No cycle -
// AgencyOnboardingService depends on Prisma and Audit only, and never on this module.
// ToMeModule: the bell's unread count carries To me's count (2027-01-02). No cycle - it reads Prisma only.
// HeldDigestService: the 09:00 ring for what came in after ringing hours (2027-01-02); RingHoursService is global.
@Module({
  imports: [LineContactModule, LineRichMenuModule, AgencyOnboardingModule, InboxIntakeModule, LineAccountModule, ToMeModule, JwtModule.register({})],
  controllers: [NotificationController, LineWebhookController, LineOaWebhookController, TelegramWebhookController, WhatsAppWebhookController, WeComController],
  providers: [NotificationService, SmartNotificationService, LineService, TelegramService, WhatsAppService, WeComService, MessagingService, PlanEscalationService, AgencyLineBotService, HeldDigestService],
  exports: [NotificationService, SmartNotificationService, LineService, TelegramService, WhatsAppService, WeComService, MessagingService, PlanEscalationService],
})
export class NotificationModule {}
