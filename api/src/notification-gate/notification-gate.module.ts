import { Global, Module } from '@nestjs/common';
import { NotificationGate } from './notification-gate.service';

// Global: every module that sends a message — and the low-level LINE / email / in-app / push /
// Telegram-WhatsApp-WeCom services themselves — asks the same gate. PrismaModule is global.
@Global()
@Module({
  providers: [NotificationGate],
  exports: [NotificationGate],
})
export class NotificationGateModule {}
