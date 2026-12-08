import { Controller, Headers, HttpCode, Logger, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from '../auth/guards';
import { RespondIoHiddenGuard } from '../common/feature-hidden.guard';
import { describeError } from '../common/swallow';
import { RespondIoSyncService } from './respondio-sync.service';
import { readEvent, signingKeys, webhookSigned } from './respondio-webhook.rules';

/** respond.io waits 5 seconds for its answer. */
const ANSWER_WITHIN_MS = 4_000;

/**
 * New messages and contacts as they happen (2026-12-08). Public, because respond.io calls it, so every
 * request must be signed with one of our keys; without RESPONDIO_WEBHOOK_KEYS nothing is accepted, and
 * the read every 15 minutes brings the same things. 404 while respond.io is hidden, like every other
 * respond.io route.
 */
@UseGuards(RespondIoHiddenGuard)
@Controller('respondio')
export class RespondIoWebhookController {
  private readonly logger = new Logger(RespondIoWebhookController.name);

  constructor(private readonly sync: RespondIoSyncService) {}

  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 600 } })
  @Post('webhook')
  @HttpCode(200)
  async receive(@Req() req: Request & { rawBody?: Buffer }, @Headers('x-webhook-signature') signature: string, @Res() res: Response) {
    if (!webhookSigned(req.rawBody, req.body, signature, signingKeys())) {
      this.logger.warn('respond.io webhook refused: signature missing or wrong (or RESPONDIO_WEBHOOK_KEYS is not set)');
      return res.status(403).send('Forbidden');
    }
    const ev = readEvent(req.body);
    const off = this.sync.off();
    if (!ev || off) return res.status(200).json({ ok: true, ignored: true });
    // done before the answer, so a failure is a 500 and respond.io sends it again; but never past its 5 seconds
    const work = this.sync.take(ev).then(() => 'done' as const);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<'late'>((r) => { timer = setTimeout(() => r('late'), ANSWER_WITHIN_MS); });
    try {
      if (await Promise.race([work, late]) === 'late') work.catch((e) => this.logger.error(`respond.io webhook: ${describeError(e)}; the next read brings it`));
      return res.status(200).json({ ok: true });
    } catch (e) {
      this.logger.error(`respond.io webhook: ${describeError(e)}`);
      return res.status(500).json({ ok: false });
    } finally {
      clearTimeout(timer);
    }
  }
}
