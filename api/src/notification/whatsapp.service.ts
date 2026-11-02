import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationGate } from '../notification-gate/notification-gate.service';

/**
 * WhatsApp integration — Meta WhatsApp Cloud API
 * เปิดใช้งานเมื่อมี env WHATSAPP_ACCESS_TOKEN + WHATSAPP_PHONE_NUMBER_ID
 * ข้อจำกัด: ข้อความ free-form ส่งได้เฉพาะภายใน 24 ชม. หลังลูกค้าทักล่าสุด (customer service window)
 * นอกช่วงนั้นต้องใช้ template message ที่อนุมัติแล้ว
 */
@Injectable()
export class WhatsAppService implements OnModuleInit {
  private readonly logger = new Logger(WhatsAppService.name);
  private readonly version = 'v20.0';

  constructor(private config: ConfigService, @Optional() private gate?: NotificationGate) {}

  /**
   * Say so at boot when this channel cannot send.
   *
   * The `channel_messaging` master switch is `defaultOn: true` and the Notification Center
   * describes it as "Messages to staff who linked Telegram, WhatsApp or WeCom" — but WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID
   * are not in deploy.ps1's `$ENV_VARS`, which is the whole production environment because
   * `--set-env-vars` replaces the set. So the switch reads ON while `enabled` is false and every
   * send returns `false` without a word: the only lines this service has ever logged are failures
   * of real API calls, which cannot happen when there is no credential to call with.
   *
   * One line, mirroring `PushService`'s `Web Push disabled — VAPID keys not set`, which is the
   * precedent in this codebase and the reason the VAPID gap was findable at all.
   */
  onModuleInit(): void {
    if (!this.enabled) this.logger.warn('WhatsApp disabled — WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID not set');
  }

  get accessToken(): string {
    return this.config.get<string>('WHATSAPP_ACCESS_TOKEN') ?? '';
  }
  get phoneNumberId(): string {
    return this.config.get<string>('WHATSAPP_PHONE_NUMBER_ID') ?? '';
  }
  // เบอร์ธุรกิจ (E.164 ไม่มี +) สำหรับสร้างลิงก์ wa.me
  get businessNumber(): string {
    return (this.config.get<string>('WHATSAPP_BUSINESS_NUMBER') ?? '').replace(/[^0-9]/g, '');
  }
  get verifyToken(): string {
    return this.config.get<string>('WHATSAPP_VERIFY_TOKEN') ?? '';
  }
  get enabled(): boolean {
    return !!this.accessToken && !!this.phoneNumberId;
  }

  /** A notification — stopped by the Telegram/WhatsApp/WeCom master switch. */
  async sendText(to: string, text: string): Promise<boolean> {
    if (this.gate && !(await this.gate.channelOn('messaging'))) return false;
    return this.post(to, text);
  }

  /** A reply inside the conversation (the webhook answering the sender) — never gated. */
  async replyText(to: string, text: string): Promise<boolean> {
    return this.post(to, text);
  }

  private async post(to: string, text: string): Promise<boolean> {
    if (!this.enabled || !to) return false;
    const number = to.replace(/[^0-9]/g, '');
    try {
      const res = await fetch(`https://graph.facebook.com/${this.version}/${this.phoneNumberId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.accessToken}` },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: number,
          type: 'text',
          text: { preview_url: false, body: text },
        }),
      });
      if (!res.ok) {
        const err = await res.text();
        this.logger.warn(`WhatsApp send to ${number} failed: HTTP ${res.status} ${err.slice(0, 160)}`);
        return false;
      }
      return true;
    } catch (e) {
      this.logger.warn(`WhatsApp send error: ${String(e).slice(0, 120)}`);
      return false;
    }
  }
}
