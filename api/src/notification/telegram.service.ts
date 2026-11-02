import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationGate } from '../notification-gate/notification-gate.service';

/**
 * Telegram Bot integration — แจ้งเตือนผ่าน Telegram (คู่ขนานกับ LINE)
 * เปิดใช้งานเมื่อมี env TELEGRAM_BOT_TOKEN (เก็บใน Secret Manager แนะนำ)
 */
@Injectable()
export class TelegramService implements OnModuleInit {
  private readonly logger = new Logger(TelegramService.name);

  constructor(private config: ConfigService, @Optional() private gate?: NotificationGate) {}

  get token(): string {
    return this.config.get<string>('TELEGRAM_BOT_TOKEN') ?? '';
  }

  get enabled(): boolean {
    return !!this.token;
  }

  get botUsername(): string {
    return this.config.get<string>('TELEGRAM_BOT_USERNAME') ?? '';
  }

  private get api(): string {
    return `https://api.telegram.org/bot${this.token}`;
  }

  // ตั้ง webhook อัตโนมัติตอนบูต (ถ้ามี token + APP_URL)
  async onModuleInit() {
  /**
   * Say so at boot when this channel cannot send.
   *
   * The `channel_messaging` master switch is `defaultOn: true` and the Notification Center
   * describes it as "Messages to staff who linked Telegram, WhatsApp or WeCom" — but TELEGRAM_BOT_TOKEN
   * is not in deploy.ps1's `$ENV_VARS`, which is the whole production environment because
   * `--set-env-vars` replaces the set. So the switch reads ON while `enabled` is false and every
   * send returns `false` without a word: the only lines this service has ever logged are failures
   * of real API calls, which cannot happen when there is no credential to call with.
   *
   * One line, mirroring `PushService`'s `Web Push disabled — VAPID keys not set`, which is the
   * precedent in this codebase and the reason the VAPID gap was findable at all.
   */
    if (!this.enabled) {
      this.logger.warn('Telegram disabled — TELEGRAM_BOT_TOKEN not set');
      return;
    }
    const appUrl = this.config.get<string>('APP_URL') ?? 'https://agency-care-1027220843311.asia-east2.run.app';
    const secret = this.config.get<string>('TELEGRAM_WEBHOOK_SECRET') ?? '';
    const url = `${appUrl.replace(/\/$/, '')}/api/telegram/webhook`;
    try {
      const res = await fetch(`${this.api}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, secret_token: secret || undefined, allowed_updates: ['message'] }),
      });
      const data = (await res.json()) as { ok: boolean; description?: string };
      this.logger.log(`Telegram setWebhook → ${url}: ${data.ok ? 'OK' : data.description}`);
    } catch (e) {
      this.logger.warn(`Telegram setWebhook failed: ${String(e).slice(0, 120)}`);
    }
  }

  /** A notification — stopped by the Telegram/WhatsApp/WeCom master switch. */
  async sendText(chatId: string | number, text: string): Promise<boolean> {
    if (this.gate && !(await this.gate.channelOn('messaging'))) return false;
    return this.post(chatId, text);
  }

  private async post(chatId: string | number, text: string): Promise<boolean> {
    if (!this.enabled || !chatId) return false;
    try {
      const res = await fetch(`${this.api}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      });
      if (!res.ok) {
        this.logger.warn(`Telegram sendMessage to ${chatId} failed: HTTP ${res.status}`);
        return false;
      }
      return true;
    } catch (e) {
      this.logger.warn(`Telegram sendMessage error: ${String(e).slice(0, 120)}`);
      return false;
    }
  }

  // ตอบกลับข้อความในแชต (ใช้ chat_id เดียวกับ sendText)
  // a reply inside the conversation is never gated — the bot must be able to answer (owner, 2026-09-22)
  async reply(chatId: string | number, text: string): Promise<void> {
    await this.post(chatId, text);
  }
}
