import { Controller, HttpCode, Logger, Optional, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../auth/guards';
import { InboxIntakeService } from '../inbox/inbox-intake.service';
import { LineAccountService } from '../line-account/line-account.service';
import { LineSource, lineSignatureValid } from '../line-account/line-account.rules';

interface LineEvent { type?: string; timestamp?: number; source?: LineSource; message?: { id?: string; type?: string; text?: string } }

/**
 * The webhook of each LINE account connected on Settings, LINE accounts (owner, 2026-12-10):
 * `POST /api/line/webhook/oa/<account id>`, the address the settings page shows for that account.
 *
 * One address per account rather than one address for all, told apart by the body's `destination`:
 * the secret that proves a request comes from LINE has to be chosen BEFORE the body can be believed,
 * and the address names it without reading anything the caller wrote. It also keeps these accounts
 * off /api/line/webhook, where the main bot binds people, answers commands and changes rich menus; none
 * of that may ever run for them. `destination` is still checked against the bot id LINE gave on Check.
 *
 * Their events only reach the Unified Inbox. Nothing here answers.
 */
@Controller('line')
export class LineOaWebhookController {
  private readonly logger = new Logger(LineOaWebhookController.name);

  constructor(private readonly accounts: LineAccountService, @Optional() private readonly inbox?: InboxIntakeService) {}

  @Public()
  @Post('webhook/oa/:id')
  @HttpCode(200)
  async webhook(@Param('id') id: string, @Req() req: Request & { rawBody?: Buffer }, @Res() res: Response) {
    const account = await this.accounts.forWebhook(id).catch(() => null);
    if (!account || !lineSignatureValid(req.rawBody, req.headers['x-line-signature'], account.secret)) {
      this.logger.warn(account ? `LINE webhook for account ${account.id} refused: signature missing or wrong` : 'LINE webhook refused: no such account, or its secret is not saved');
      return res.status(403).json({ ok: false, message: 'Invalid signature' });
    }
    const body = (req.body ?? {}) as { destination?: unknown; events?: unknown };
    if (account.botUserId && body.destination !== account.botUserId) {
      // signed with this account's secret, yet meant for another bot: two accounts share a secret
      this.logger.warn(`LINE webhook for account ${account.id} refused: it was meant for another bot`);
      return res.status(403).json({ ok: false, message: 'Wrong destination' });
    }
    res.json({ ok: true });
    void this.accounts.heard(account.id, body.destination).catch((e) => this.logger.warn(`LINE account ${account.id}: ${(e as Error).message}`));
    // switched off: LINE's own Verify button still succeeds, and nothing is kept
    if (!account.enabled || !this.inbox || !Array.isArray(body.events)) return undefined;
    const events = body.events as LineEvent[];
    setImmediate(() => {
      void (async () => {
        for (const e of events) await this.inbox!.lineEvent(account.accountId, e);
      })().catch((e) => this.logger.error(`LINE account ${account.id}: ${(e as Error).message}`));
    });
    return undefined;
  }
}
