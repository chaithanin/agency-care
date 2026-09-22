import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LineService } from './line.service';
import { TelegramService } from './telegram.service';
import { WhatsAppService } from './whatsapp.service';
import { WeComService } from './wecom.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';

/**
 * ส่งแจ้งเตือนแบบ multi-channel — ส่งไปทุกช่องทางที่พนักงานผูกไว้ (LINE + Telegram)
 * ใช้แทนการเรียก line.pushText ตรง ๆ เพื่อให้ Telegram ได้รับด้วยอัตโนมัติ
 */
@Injectable()
export class MessagingService {
  constructor(
    private prisma: PrismaService,
    private line: LineService,
    private telegram: TelegramService,
    private whatsapp: WhatsAppService,
    private wecom: WeComService,
    @Optional() private gate?: NotificationGate, // optional only for bare unit tests
  ) {}

  private async on(key: string): Promise<boolean> {
    return this.gate ? this.gate.isOn(key) : true;
  }

  /** A message that belongs to a notification on the Notification Center page — sent only while it is on. */
  async notifyEmployeeFor(key: string, employeeId: string, text: string) {
    if (!(await this.on(key))) return { line: false, telegram: false, whatsapp: false, wecom: false };
    return this.notifyEmployee(employeeId, text);
  }

  async notifyEmployeeCardFor(key: string, employeeId: string, altText: string, bubble: object, fallbackText: string) {
    if (!(await this.on(key))) return { line: false, telegram: false, whatsapp: false, wecom: false };
    return this.notifyEmployeeCard(employeeId, altText, bubble, fallbackText);
  }

  /** ส่งข้อความหาปลายทางที่ให้มาโดยตรง (มี id ของช่องทางอยู่แล้ว) */
  async notify(
    target: { lineUserId?: string | null; telegramChatId?: string | null; whatsappNumber?: string | null; wecomUserId?: string | null },
    text: string,
  ): Promise<{ line: boolean; telegram: boolean; whatsapp: boolean; wecom: boolean }> {
    const [line, telegram, whatsapp, wecom] = await Promise.all([
      target.lineUserId ? this.line.pushSmart(target.lineUserId, text) : Promise.resolve(false),
      target.telegramChatId ? this.telegram.sendText(target.telegramChatId, text) : Promise.resolve(false),
      target.whatsappNumber ? this.whatsapp.sendText(target.whatsappNumber, text) : Promise.resolve(false),
      target.wecomUserId ? this.wecom.sendText(target.wecomUserId, text) : Promise.resolve(false),
    ]);
    return { line, telegram, whatsapp, wecom };
  }

  /** ส่งข้อความหาพนักงาน (ดึงช่องทางทั้งหมดให้) */
  async notifyEmployee(employeeId: string, text: string) {
    const emp = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { lineUserId: true, telegramChatId: true, whatsappNumber: true, wecomUserId: true },
    });
    if (!emp) return { line: false, telegram: false, whatsapp: false, wecom: false };
    return this.notify(emp, text);
  }

  /**
   * ส่งการ์ดสวย (LINE Flex) + ข้อความธรรมดาเป็น fallback ให้ช่องทางอื่น
   * ใช้กับทุกการแจ้งเตือน เพื่อให้หน้าตาเหมือนกันทั้งระบบ
   */
  async notifyEmployeeCard(employeeId: string, altText: string, bubble: object, fallbackText: string) {
    const emp = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { lineUserId: true, telegramChatId: true, whatsappNumber: true, wecomUserId: true },
    });
    if (!emp) return { line: false, telegram: false, whatsapp: false, wecom: false };
    const [line, telegram, whatsapp, wecom] = await Promise.all([
      emp.lineUserId ? this.line.pushFlex(emp.lineUserId, altText, { type: 'carousel', contents: [bubble] }) : Promise.resolve(false),
      emp.telegramChatId ? this.telegram.sendText(emp.telegramChatId, fallbackText) : Promise.resolve(false),
      emp.whatsappNumber ? this.whatsapp.sendText(emp.whatsappNumber, fallbackText) : Promise.resolve(false),
      emp.wecomUserId ? this.wecom.sendText(emp.wecomUserId, fallbackText) : Promise.resolve(false),
    ]);
    return { line, telegram, whatsapp, wecom };
  }
}
