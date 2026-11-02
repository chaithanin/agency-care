import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationGate } from '../notification-gate/notification-gate.service';

/**
 * WeChat Work (WeCom / 企业微信) integration — แจ้งเตือนพนักงานภายในองค์กร
 * เปิดใช้งานเมื่อมี env WECOM_CORP_ID + WECOM_CORP_SECRET + WECOM_AGENT_ID
 * push ด้วย userid ได้เลย ไม่ติดกำหนดหน้าต่างเวลา (ต่างจาก WhatsApp)
 */
@Injectable()
export class WeComService implements OnModuleInit {
  private readonly logger = new Logger(WeComService.name);
  private tokenCache: { token: string; expiresAt: number } | null = null;

  constructor(private config: ConfigService, @Optional() private gate?: NotificationGate) {}

  /**
   * Say so at boot when this channel cannot send.
   *
   * The `channel_messaging` master switch is `defaultOn: true` and the Notification Center
   * describes it as "Messages to staff who linked Telegram, WhatsApp or WeCom" — but WECOM_CORP_ID, WECOM_CORP_SECRET and WECOM_AGENT_ID
   * are not in deploy.ps1's `$ENV_VARS`, which is the whole production environment because
   * `--set-env-vars` replaces the set. So the switch reads ON while `enabled` is false and every
   * send returns `false` without a word: the only lines this service has ever logged are failures
   * of real API calls, which cannot happen when there is no credential to call with.
   *
   * One line, mirroring `PushService`'s `Web Push disabled — VAPID keys not set`, which is the
   * precedent in this codebase and the reason the VAPID gap was findable at all.
   */
  onModuleInit(): void {
    if (!this.enabled) this.logger.warn('WeCom disabled — WECOM_CORP_ID, WECOM_CORP_SECRET and WECOM_AGENT_ID not set');
  }

  get corpId(): string { return this.config.get<string>('WECOM_CORP_ID') ?? ''; }
  get corpSecret(): string { return this.config.get<string>('WECOM_CORP_SECRET') ?? ''; }
  get agentId(): string { return this.config.get<string>('WECOM_AGENT_ID') ?? ''; }
  get enabled(): boolean { return !!this.corpId && !!this.corpSecret && !!this.agentId; }

  // access_token (cache ~7200s)
  private async getToken(): Promise<string | null> {
    if (this.tokenCache && this.tokenCache.expiresAt > Date.now() + 30000) return this.tokenCache.token;
    if (!this.enabled) return null;
    try {
      const res = await fetch(`https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${this.corpId}&corpsecret=${this.corpSecret}`);
      const data = (await res.json()) as { errcode: number; errmsg: string; access_token?: string; expires_in?: number };
      if (data.errcode !== 0 || !data.access_token) {
        this.logger.warn(`WeCom gettoken failed: ${data.errmsg}`);
        return null;
      }
      this.tokenCache = { token: data.access_token, expiresAt: Date.now() + (data.expires_in ?? 7200) * 1000 };
      return data.access_token;
    } catch (e) {
      this.logger.warn(`WeCom gettoken error: ${String(e).slice(0, 120)}`);
      return null;
    }
  }

  async sendText(userId: string, content: string): Promise<boolean> {
    if (!this.enabled || !userId) return false;
    // the Telegram/WhatsApp/WeCom master switch
    if (this.gate && !(await this.gate.channelOn('messaging'))) return false;
    const token = await this.getToken();
    if (!token) return false;
    try {
      const res = await fetch(`https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ touser: userId, msgtype: 'text', agentid: Number(this.agentId), text: { content } }),
      });
      const data = (await res.json()) as { errcode: number; errmsg: string };
      if (data.errcode !== 0) {
        this.logger.warn(`WeCom send to ${userId} failed: ${data.errmsg}`);
        return false;
      }
      return true;
    } catch (e) {
      this.logger.warn(`WeCom send error: ${String(e).slice(0, 120)}`);
      return false;
    }
  }

  // แลก OAuth code → userid (ใช้ตอนผูกบัญชีผ่าน WeChat Work OAuth)
  async getUserIdByCode(code: string): Promise<string | null> {
    const token = await this.getToken();
    if (!token) return null;
    try {
      const res = await fetch(`https://qyapi.weixin.qq.com/cgi-bin/auth/getuserinfo?access_token=${token}&code=${code}`);
      const data = (await res.json()) as { errcode: number; errmsg: string; userid?: string; UserId?: string };
      if (data.errcode !== 0) { this.logger.warn(`WeCom getuserinfo failed: ${data.errmsg}`); return null; }
      return data.userid ?? data.UserId ?? null;
    } catch (e) {
      this.logger.warn(`WeCom getuserinfo error: ${String(e).slice(0, 120)}`);
      return null;
    }
  }

  // สร้าง OAuth authorize URL — ต้องเปิดในแอป WeChat Work
  buildOAuthUrl(redirectUri: string, state: string): string {
    const params = new URLSearchParams({
      appid: this.corpId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'snsapi_base',
      state,
      agentid: this.agentId,
    });
    return `https://open.weixin.qq.com/connect/oauth2/authorize?${params.toString()}#wechat_redirect`;
  }
}
