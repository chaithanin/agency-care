import { Controller, Get, Headers, Post, Req, Res, HttpCode, Logger, Query } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { WhatsAppService } from './whatsapp.service';
import { Public } from '../auth/guards';
import { businessDay } from '../common/day-range';
import { signatureValid } from '../integrations/meta/meta-leads.rules';

@Controller('whatsapp')
export class WhatsAppWebhookController {
  private readonly logger = new Logger(WhatsAppWebhookController.name);

  constructor(
    private readonly config: ConfigService,
    private readonly db: PrismaService,
    private readonly wa: WhatsAppService,
    private readonly jwt: JwtService,
  ) {}

  /** Meta webhook verification (GET) */
  @Public()
  @Get('webhook')
  verify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
    @Res() res: Response,
  ) {
    if (mode === 'subscribe' && token && token === this.wa.verifyToken) {
      return res.status(200).send(challenge);
    }
    return res.status(403).send('Forbidden');
  }

  /**
   * Incoming messages (POST). Public, because Meta calls it, so it must carry Meta's signature over
   * the exact bytes received - the same check as /meta/webhook. Without it anybody could post a
   * message "from" any number: the bot would write to that number, and a link could be made to it.
   * The bot's Meta app may be another one than the Meta Center's: WHATSAPP_APP_SECRET wins when set.
   */
  @Public()
  @Post('webhook')
  @HttpCode(200)
  async incoming(
    @Req() req: Request & { rawBody?: Buffer },
    @Res() res: Response,
    @Headers('x-hub-signature-256') signature?: string,
  ) {
    const secret = this.config.get<string>('WHATSAPP_APP_SECRET') || this.config.get<string>('META_APP_SECRET');
    if (!signatureValid(req.rawBody, signature, secret)) {
      this.logger.warn('WhatsApp bot webhook refused: signature missing or wrong (or no app secret is set)');
      return res.status(403).send('Forbidden');
    }
    const body = req.body as {
      entry?: Array<{ changes?: Array<{ value?: { messages?: Array<{ from: string; text?: { body?: string } }> } }> }>;
    };
    setImmediate(() => this.handle(body).catch((e) => this.logger.error(String(e))));
    return res.json({ ok: true });
  }

  private async handle(body: any) {
    const messages = body?.entry?.[0]?.changes?.[0]?.value?.messages;
    if (!Array.isArray(messages)) return;
    for (const m of messages) {
      const from = m.from as string; // wa_id (phone, no +)
      const text = (m.text?.body ?? '').trim();
      if (!from) continue;

      // "LINK <token>" หรือ "LINK-<token>" → ผูกบัญชี
      const linkMatch = text.match(/^LINK[-\s]+(.+)$/i);
      if (linkMatch) {
        try {
          const payload = await this.jwt.verifyAsync<{ sub: string; employeeId: string; purpose: string }>(linkMatch[1].trim(), {
            secret: this.config.get<string>('JWT_ACCESS_SECRET'),
          });
          if (payload.purpose !== 'whatsapp-link') throw new Error('bad purpose');
          await this.db.employee.updateMany({ where: { whatsappNumber: from, NOT: { id: payload.employeeId } }, data: { whatsappNumber: null } });
          await this.db.employee.update({ where: { id: payload.employeeId }, data: { whatsappNumber: from } });
          await this.wa.replyText(from, '✅ WhatsApp linked successfully! You will now receive Agency Care notifications here.');
        } catch {
          await this.wa.replyText(from, '❌ Link expired or invalid. Open the app and try "Connect WhatsApp" again.');
        }
        continue;
      }

      const lower = text.toLowerCase();
      if (lower === 'status') {
        const emp = await this.db.employee.findFirst({ where: { whatsappNumber: from } });
        if (!emp) { await this.wa.replyText(from, '❌ Account not linked. Open the app and connect WhatsApp first.'); continue; }
        // Today in Bangkok (owner, 2026-11-19): `checkinAt` is a timestamp.
        const { start, endExclusive } = businessDay();
        const [checkins, tasks] = await Promise.all([
          this.db.visitCheckin.count({ where: { employeeId: emp.id, checkinAt: { gte: start, lt: endExclusive } } }),
          this.db.task.count({ where: { assignedToId: emp.id, status: { not: 'done' } } }),
        ]);
        await this.wa.replyText(from, `📊 Your Status Today\n✅ Check-ins: ${checkins}\n📋 Pending Tasks: ${tasks}`);
        continue;
      }
      if (lower === 'help') {
        await this.wa.replyText(from, '🤖 Agency Care\nCommands: status, help\nYou receive automatic reminders here.');
        continue;
      }
    }
  }
}
