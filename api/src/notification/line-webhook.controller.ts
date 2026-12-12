import { Controller, Post, Req, Res, HttpCode, Logger, Optional } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../prisma/prisma.service';
import { LineService } from './line.service';
import { LineContactService } from '../line-contact/line-contact.service';
import { Public } from '../auth/guards';
import { LineRichMenuService } from '../line-rich-menu/line-rich-menu.service';
import { AgencyLineBotService } from './agency-line-bot.service';
import { businessDay } from '../common/day-range';
import { InboxIntakeService } from '../inbox/inbox-intake.service';
import { botMayAnswer } from '../line-account/line-account.rules';

interface LineEvent {
  type: string;
  timestamp?: number;
  replyToken?: string;
  source?: { type: string; userId?: string; groupId?: string; roomId?: string };
  message?: { type: string; id: string; text?: string; fileName?: string; title?: string; address?: string };
  postback?: { data: string };
}

interface LineWebhookBody {
  destination: string;
  events: LineEvent[];
}

@Controller('line')
export class LineWebhookController {
  private readonly logger = new Logger(LineWebhookController.name);

  constructor(
    private readonly config: ConfigService,
    private readonly db: PrismaService,
    private readonly line: LineService,
    private readonly lineContacts: LineContactService,
    private readonly richMenu: LineRichMenuService,
    private readonly agencyBot: AgencyLineBotService,
    @Optional() private readonly inbox?: InboxIntakeService,
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  /** LINE Webhook endpoint — ลงทะเบียนที่ LINE Developers Console */
  @Public()
  @Post('webhook')
  @HttpCode(200)
  async webhook(@Req() req: Request, @Res() res: Response) {
    // 1) Verify X-Line-Signature
    const secret = this.config.get<string>('LINE_CHANNEL_SECRET') ?? '';
    const signature = req.headers['x-line-signature'] as string;
    const rawBody: Buffer = (req as unknown as { rawBody?: Buffer }).rawBody ?? Buffer.from(JSON.stringify(req.body));

    // No secret, or no signature, means we cannot tell LINE from anyone else, so we refuse.
    //
    // This used to be `if (secret && signature)`, which skipped the whole check when either was
    // missing — deploy.ps1 says so outright, because LINE_CHANNEL_SECRET is an optional secret.
    // An unsigned POST here reaches handleEvent, which binds an Agency to a LINE account on an
    // `AG-xxxx` code and, on `unfollow`, clears `Employee.lineUserId` for anyone. The secret IS
    // attached to the live revision (checked 2026-11-03), so closing this changes nothing in
    // production; if it is ever dropped, LINE stops working loudly instead of quietly accepting
    // anybody.
    if (!secret || !signature) {
      this.logger.warn(secret ? 'LINE webhook rejected: no signature' : 'LINE webhook rejected: LINE_CHANNEL_SECRET is not set');
      return res.status(403).json({ ok: false, message: 'Invalid signature' });
    }
    const expected = createHmac('sha256', secret).update(rawBody).digest('base64');
    try {
      const isValid = timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
      if (!isValid) {
        this.logger.warn('LINE webhook signature mismatch');
        return res.status(403).json({ ok: false, message: 'Invalid signature' });
      }
    } catch {
      return res.status(403).json({ ok: false, message: 'Signature error' });
    }

    // 2) Signed by LINE. Process events asynchronously — return 200 immediately
    const body = req.body as LineWebhookBody;
    setImmediate(() => this.processEvents(body.events ?? []).catch(e => this.logger.error(e)));

    return res.json({ ok: true });
  }

  private async processEvents(events: LineEvent[]) {
    for (const event of events) {
      try {
        await this.handleEvent(event);
      } catch (e) {
        this.logger.error(`Event handling failed: ${String(e)}`);
      }
    }
  }

  private async handleEvent(event: LineEvent) {
    // A group or a chat room (owner, 2026-12-10): the bot says nothing there, and nothing of it is kept,
    // in the Unified Inbox or anywhere else. It used to answer every line of a group with 'Type "help"',
    // and "status" read a colleague's task count out to the whole group.
    if (!botMayAnswer(event.source)) return;

    const lineUserId = event.source?.userId;
    if (!lineUserId) return;

    // Events module (CEMS): ONLY `cems_*` postbacks and the `#event` keyword, and ONLY when EVENTS_ENABLED=1.
    // Everything else — including all existing commands/postbacks — falls through below exactly as before.
    if (process.env.EVENTS_ENABLED === '1') {
      const evt = this.eventsHandler();
      if (evt?.handles(event)) {
        const reply = await evt.handle(event).catch((e: Error) => { this.logger.warn(`events handler failed: ${e.message.slice(0, 120)}`); return ''; });
        if (reply) await this.replyText(event.replyToken, reply);
        return;
      }
    }

    // Follow event — user adds the bot
    if (event.type === 'follow') {
      this.logger.log(`New follower: ${lineUserId}`);
      // Record the follower as a LINE contact. Rule 1: always Unclassified (no roles) unless the
      // lineUserId is already bound to an Employee/Agency — the service decides, never this handler.
      await this.lineContacts.onFollow(lineUserId).catch((e) =>
        this.logger.warn(`onFollow contact upsert failed: ${(e as Error).message}`));
      await this.replyText(event.replyToken, '👋 Welcome! Agency Care is ready to notify you.\n\nSend "bind" to link your account with the system.');
      // a returning follower who is already linked gets their staff/agency menu back
      await this.richMenu.refreshFor(lineUserId);
      return;
    }

    // Unfollow event
    if (event.type === 'unfollow') {
      // Remove lineUserId from employee
      await this.db.employee.updateMany({ where: { lineUserId }, data: { lineUserId: null } });
      // Rule 5: never delete the contact — mark inactive so send history still resolves.
      await this.lineContacts.onUnfollow(lineUserId).catch(() => {});
      return;
    }

    // What people write to us goes to the Unified Inbox (2026-12-08); the bot's own commands do not
    const { answeredByUs } = (event.type === 'message' && (await this.inbox?.lineMessage(event))) || { answeredByUs: false };

    // Text message
    if (event.type === 'message' && event.message?.type === 'text') {
      const raw = (event.message.text ?? '').trim();
      const text = raw.toLowerCase();

      // Agency LINE binding — agency ส่งโค้ด "AG-XXXXXX" ที่ได้จากเซลส์ → ผูก lineUserId
      if (/^ag-[a-z0-9]{4,8}$/i.test(raw)) {
        const code = raw.toUpperCase();
        const agency = await this.db.agency.findFirst({ where: { lineBindCode: code } });
        if (agency) {
          await this.db.agency.update({ where: { id: agency.id }, data: { lineUserId, lineBindCode: null } });
          // switch this chat to the agency menu right away
          await this.richMenu.refreshFor(lineUserId);
          await this.replyText(event.replyToken, `✅ Linked to ${agency.name}. You'll now receive our price lists and promotions here.`);
        } else {
          await this.replyText(event.replyToken, '❌ Invalid or expired code. Please ask your GTG sales contact for a new link code.');
        }
        return;
      }

      if (text === 'ผูก' || text === 'bind' || text === 'link') {
        await this.replyText(event.replyToken, '🔗 Sign in to Agency Care and click "Link LINE" in your Profile page.');
        return;
      }

      if (text === 'status') {
        const emp = await this.db.employee.findFirst({ where: { lineUserId } });
        if (emp) {
          // Today in Bangkok (owner, 2026-11-19): `checkinAt` is a timestamp.
          const { start, endExclusive } = businessDay();
          const checkins = await this.db.visitCheckin.count({ where: { employeeId: emp.id, checkinAt: { gte: start, lt: endExclusive } } });
          const tasks = await this.db.task.count({ where: { assignedToId: emp.id, status: { not: 'done' } } });
          await this.replyText(event.replyToken, `📊 Your Status Today\n\n✅ Check-ins: ${checkins}\n📋 Pending Tasks: ${tasks}\n\nOpen App: ${this.config.get('APP_URL') ?? 'https://agency-care-1027220843311.asia-east2.run.app'}`);
        } else {
          await this.replyText(event.replyToken, '❌ Account not linked. Please sign in and link your LINE account first.');
        }
        return;
      }

      if (text === 'help') {
        await this.replyText(event.replyToken,
          '🤖 Agency Care Bot\n\n' +
          '📌 Available Commands:\n' +
          '• status — View today\'s tasks\n' +
          '• help — View all commands\n\n' +
          '🔔 Automatic Notifications:\n' +
          '• 08:00 Daily Brief\n' +
          '• 12:00 Midday Reminder\n' +
          '• 16:00 Follow-up\n' +
          '• 18:00 Overdue Alert'
        );
        return;
      }

      // Default. Not while a colleague is talking to them: the bot would answer over them.
      if (!answeredByUs) await this.replyText(event.replyToken, '🤖 Type "help" to see available commands.');
    }

    // Postback (from Flex Message buttons)
    if (event.type === 'postback' && event.postback?.data) {
      const data = new URLSearchParams(event.postback.data);
      const action = data.get('action');

      // rich menu buttons for agencies / not-yet-linked users — answered inside LINE
      if (this.agencyBot.handles(action)) {
        const text = await this.agencyBot.reply(action!, lineUserId).catch((e) => {
          this.logger.warn(`agency menu reply failed: ${(e as Error).message.slice(0, 120)}`);
          return 'Sorry, something went wrong. Please try again in a moment.';
        });
        await this.replyText(event.replyToken, text);
        return;
      }

      if (action === 'status') {
        const emp = await this.db.employee.findFirst({ where: { lineUserId } });
        if (emp) {
          await this.replyText(event.replyToken, `📊 Open the app to view details: ${this.config.get('APP_URL') ?? 'https://agency-care-1027220843311.asia-east2.run.app'}`);
        }
      }
    }
  }

  /** Lazy lookup keeps NotificationModule free of a dependency on EventsModule (which itself imports NotificationModule). */
  private eventsHandler(): { handles(e: LineEvent): boolean; handle(e: LineEvent): Promise<string> } | null {
    try { return this.moduleRef?.get('EVENTS_LINE_HANDLER', { strict: false }) ?? null; } catch { return null; }
  }

  private async replyText(replyToken: string | undefined, text: string) {
    if (!replyToken) return;
    const token = this.config.get<string>('LINE_CHANNEL_ACCESS_TOKEN') ?? '';
    if (!token) return;
    try {
      await fetch('https://api.line.me/v2/bot/message/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ replyToken, messages: [{ type: 'text', text }] }),
      });
    } catch (e) {
      this.logger.error(`Reply failed: ${String(e)}`);
    }
  }
}
