import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * WhatsApp integration — Meta WhatsApp Cloud API
 * เปิดใช้งานเมื่อมี env WHATSAPP_ACCESS_TOKEN + WHATSAPP_PHONE_NUMBER_ID
 * ข้อจำกัด: ข้อความ free-form ส่งได้เฉพาะภายใน 24 ชม. หลังลูกค้าทักล่าสุด (customer service window)
 * นอกช่วงนั้นต้องใช้ template message ที่อนุมัติแล้ว
 */
@Injectable()
export class WhatsAppService {
  private readonly logger = new Logger(WhatsAppService.name);
  private readonly version = 'v20.0';

  constructor(private config: ConfigService) {}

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

  async sendText(to: string, text: string): Promise<boolean> {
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
