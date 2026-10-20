/**
 * Delivering agency changes to CTN Booking.
 *
 * A change to an agency enqueues an event rather than posting it inline: the
 * agency write must not fail because CTN is slow or down, and a delivery that
 * fails must be retried, not lost. The row in `ctn_outbox` is the durable queue;
 * a scheduled sweep drains it, signs each event with the shared secret CTN
 * verifies against, and records the outcome with growing backoff. An event that
 * exhausts its attempts is parked as `dead_letter` for an operator, never
 * dropped and never retried forever.
 *
 * Inert until configured: with no CTN URL and secret, enqueue still records the
 * event (so nothing is lost the moment the connection is turned on) but the
 * sweep sends nothing.
 */

import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { IntegrationConfig } from './integration.config';
import { signBody, SIGNATURE_HEADER, TIMESTAMP_HEADER, EVENT_ID_HEADER } from './webhook-signature';
import type { CtnAgencyData, CtnAgencyEventType } from './ctn-mapping';
import { describeError } from '../common/swallow';
import { CatchCron } from '../common/catch-cron';

const MAX_ATTEMPTS = 8;
const BATCH = 20;
const REQUEST_TIMEOUT_MS = 10_000;

/** 1m, 2m, 4m … capped at an hour. */
const backoffMs = (attempt: number): number =>
  Math.min(60_000 * 2 ** Math.max(0, attempt - 1), 60 * 60 * 1000);

@Injectable()
export class CtnOutboxService {
  private readonly logger = new Logger(CtnOutboxService.name);
  private sweeping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: IntegrationConfig,
  ) {}

  /**
   * Records an agency event for delivery.
   *
   * Best-effort and swallows its own errors: enqueuing a webhook must never be
   * the reason an agency create or update fails. A lost enqueue is recoverable
   * (the next change re-sends the current state); a failed agency write is not.
   */
  async enqueueAgencyEvent(type: CtnAgencyEventType, data: CtnAgencyData): Promise<void> {
    try {
      await this.prisma.ctnOutbox.create({ data: { eventType: type, payload: data as object } });
    } catch (err) {
      this.logger.warn(`Could not enqueue ${type} for ${data.agencyId}: ${String(err).slice(0, 200)}`);
    }
  }

  /** Drains due events toward CTN. Scheduled; also callable for a test. */
  @Cron(CronExpression.EVERY_30_SECONDS)
  @CatchCron()
  async sweep(): Promise<{ attempted: number; delivered: number; failed: number }> {
    const summary = { attempted: 0, delivered: 0, failed: 0 };
    if (!this.config.outboundConfigured || this.sweeping) return summary;

    this.sweeping = true;
    try {
      const due = await this.prisma.ctnOutbox.findMany({
        where: { status: { in: ['pending', 'failed'] }, nextAttemptAt: { lte: new Date() } },
        orderBy: { createdAt: 'asc' },
        take: BATCH,
      });

      for (const event of due) {
        summary.attempted += 1;
        const ok = await this.deliver(event);
        if (ok) summary.delivered += 1;
        else summary.failed += 1;
      }
      if (summary.attempted > 0) {
        this.logger.log(
          `CTN delivery: ${summary.delivered}/${summary.attempted} (${summary.failed} failed)`,
        );
      }
    } finally {
      this.sweeping = false;
    }
    return summary;
  }

  private async deliver(event: {
    id: string;
    eventType: string;
    payload: unknown;
    attempts: number;
  }): Promise<boolean> {
    const body = JSON.stringify({
      eventId: event.id,
      type: event.eventType,
      occurredAt: new Date().toISOString(),
      data: event.payload,
    });
    const { signature, timestamp } = signBody(this.config.ctnWebhookSecret, body);

    try {
      const response = await fetch(this.config.ctnWebhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [SIGNATURE_HEADER]: signature,
          [TIMESTAMP_HEADER]: timestamp,
          [EVENT_ID_HEADER]: event.id,
        },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (response.ok) {
        await this.prisma.ctnOutbox.update({
          where: { id: event.id },
          data: { status: 'processed', processedAt: new Date(), lastError: null },
        });
        return true;
      }

      // CTN answers 202 for an event type it does not act on — a success, not a
      // failure: the delivery arrived and was understood.
      if (response.status === 202) {
        await this.prisma.ctnOutbox.update({
          where: { id: event.id },
          data: { status: 'processed', processedAt: new Date(), lastError: 'ignored by CTN (202)' },
        });
        return true;
      }

      const permanent = response.status >= 400 && response.status < 500 && response.status !== 429;
      await this.fail(event, `HTTP ${response.status}`, permanent);
      return false;
    } catch (err) {
      await this.fail(event, describeError(err, 500), false);
      return false;
    }
  }

  private async fail(
    event: { id: string; attempts: number },
    reason: string,
    permanent: boolean,
  ): Promise<void> {
    const attempts = event.attempts + 1;
    const exhausted = permanent || attempts >= MAX_ATTEMPTS;
    await this.prisma.ctnOutbox.update({
      where: { id: event.id },
      data: {
        attempts,
        lastError: reason,
        status: exhausted ? 'dead_letter' : 'failed',
        nextAttemptAt: exhausted ? new Date() : new Date(Date.now() + backoffMs(attempts)),
      },
    });
  }
}
