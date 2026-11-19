import { Controller, Post, Req, Res, HttpCode, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramService } from './telegram.service';
import { Public } from '../auth/guards';
import { businessDay } from '../common/day-range';

interface TgUpdate {
  message?: {
    chat: { id: number };
    from?: { id: number; username?: string; first_name?: string };
    text?: string;
  };
}

@Controller('telegram')
export class TelegramWebhookController {
  private readonly logger = new Logger(TelegramWebhookController.name);

  constructor(
    private readonly config: ConfigService,
    private readonly db: PrismaService,
    private readonly tg: TelegramService,
    private readonly jwt: JwtService,
  ) {}

  /** Telegram webhook — ตั้งค่าอัตโนมัติตอนบูต (TelegramService.onModuleInit) */
  @Public()
  @Post('webhook')
  @HttpCode(200)
  async webhook(@Req() req: Request, @Res() res: Response) {
    // ตรวจ secret token (ถ้าตั้งไว้)
    const secret = this.config.get<string>('TELEGRAM_WEBHOOK_SECRET') ?? '';
    if (secret && req.headers['x-telegram-bot-api-secret-token'] !== secret) {
      return res.status(403).json({ ok: false });
    }
    const body = req.body as TgUpdate;
    setImmediate(() => this.handle(body).catch((e) => this.logger.error(String(e))));
    return res.json({ ok: true });
  }

  private async handle(update: TgUpdate) {
    const msg = update.message;
    if (!msg?.chat?.id) return;
    const chatId = String(msg.chat.id);
    const text = (msg.text ?? '').trim();

    // /start <token> → ผูกบัญชี
    if (text.startsWith('/start')) {
      const parts = text.split(/\s+/);
      const linkToken = parts[1];
      if (!linkToken) {
        await this.tg.reply(chatId, '👋 Welcome to Agency Care!\n\nTo link your account, open the app → Notifications/Connections → "Connect Telegram".');
        return;
      }
      try {
        const payload = await this.jwt.verifyAsync<{ sub: string; employeeId: string; purpose: string }>(linkToken, {
          secret: this.config.get<string>('JWT_ACCESS_SECRET'),
        });
        if (payload.purpose !== 'telegram-link') throw new Error('bad purpose');
        // ถ้า chatId นี้ผูกกับคนอื่นอยู่ → ปลดก่อน
        await this.db.employee.updateMany({ where: { telegramChatId: chatId, NOT: { id: payload.employeeId } }, data: { telegramChatId: null } });
        await this.db.employee.update({ where: { id: payload.employeeId }, data: { telegramChatId: chatId } });
        await this.tg.reply(chatId, '✅ Telegram linked successfully! You will now receive Agency Care notifications here.');
      } catch {
        await this.tg.reply(chatId, '❌ Link expired or invalid. Please open the app and try "Connect Telegram" again.');
      }
      return;
    }

    const lower = text.toLowerCase();
    if (lower === 'status') {
      const emp = await this.db.employee.findFirst({ where: { telegramChatId: chatId } });
      if (!emp) { await this.tg.reply(chatId, '❌ Account not linked. Open the app and connect Telegram first.'); return; }
      // Today in Bangkok (owner, 2026-11-19): `checkinAt` is a timestamp.
      const { start, endExclusive } = businessDay();
      const [checkins, tasks] = await Promise.all([
        this.db.visitCheckin.count({ where: { employeeId: emp.id, checkinAt: { gte: start, lt: endExclusive } } }),
        this.db.task.count({ where: { assignedToId: emp.id, status: { not: 'done' } } }),
      ]);
      await this.tg.reply(chatId, `📊 <b>Your Status Today</b>\n✅ Check-ins: ${checkins}\n📋 Pending Tasks: ${tasks}`);
      return;
    }
    if (lower === 'help' || lower === '/help') {
      await this.tg.reply(chatId, '🤖 <b>Agency Care Bot</b>\n\nCommands:\n• status — today\'s tasks\n• help — this message\n\nYou receive automatic reminders (daily brief, follow-ups, overdue alerts).');
      return;
    }
    await this.tg.reply(chatId, 'Type "help" to see commands.');
  }
}
