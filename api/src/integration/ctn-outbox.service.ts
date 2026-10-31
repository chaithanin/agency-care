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
 *
 * A parked event used to be invisible: `dead_letter` was written here and read
 * nowhere — no endpoint, no screen, no way to send it again. It is now summarised
 * on the status endpoint, listed for an operator, retryable, and announced once
 * per sweep when events give up.
 */

import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { IntegrationConfig } from './integration.config';
import { signBody, SIGNATURE_HEADER, TIMESTAMP_HEADER, EVENT_ID_HEADER } from './webhook-signature';
import type { CtnAgencyData, CtnAgencyEventType } from './ctn-mapping';
import { describeError } from '../common/swallow';
import { CatchCron } from '../common/catch-cron';
import { NotificationService } from '../notification/notification.service';
import {
  summarise, retryPlan, shortError, stuckNotice, STUCK, RETRY_PATCH, type QueueSummary,
} from './ctn-outbox.rules';

export const CTN_DELIVERY_STUCK = 'ctn_delivery_stuck';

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
    private readonly notify: NotificationService,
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
  @CatchCron({ everySeconds: 30 })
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

      let parked = 0;
      let parkReason = '';
      for (const event of due) {
        summary.attempted += 1;
        const outcome = await this.deliver(event);
        if (outcome.ok) summary.delivered += 1;
        else summary.failed += 1;
        if (outcome.parked) {
          parked += 1;
          parkReason = outcome.reason ?? parkReason;
        }
      }
      if (summary.attempted > 0) {
        this.logger.log(
          `CTN delivery: ${summary.delivered}/${summary.attempted} (${summary.failed} failed)`,
        );
      }
      // One message for the whole sweep: an outage parks everything due at once,
      // and twenty identical alarms are how people learn to ignore an alarm.
      if (parked > 0) await this.announceStuck(parked, parkReason);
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
  }): Promise<{ ok: boolean; parked: boolean; reason?: string }> {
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
        return { ok: true, parked: false };
      }

      // CTN answers 202 for an event type it does not act on — a success, not a
      // failure: the delivery arrived and was understood.
      if (response.status === 202) {
        await this.prisma.ctnOutbox.update({
          where: { id: event.id },
          data: { status: 'processed', processedAt: new Date(), lastError: 'ignored by CTN (202)' },
        });
        return { ok: true, parked: false };
      }

      const permanent = response.status >= 400 && response.status < 500 && response.status !== 429;
      const reason = `HTTP ${response.status}`;
      const parked = await this.fail(event, reason, permanent);
      return { ok: false, parked, reason };
    } catch (err) {
      const reason = describeError(err, 500);
      const parked = await this.fail(event, reason, false);
      return { ok: false, parked, reason };
    }
  }

  /** Records the failure. Answers whether this one gave up. */
  private async fail(
    event: { id: string; attempts: number },
    reason: string,
    permanent: boolean,
  ): Promise<boolean> {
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
    return exhausted;
  }

  /** Tells the people who can act. Best-effort: a failed alarm must not fail the sweep. */
  private async announceStuck(count: number, reason: string): Promise<void> {
    try {
      const { title, body } = stuckNotice(count, shortError(reason));
      const admins = await this.prisma.user.findMany({
        where: { role: { in: ['admin', 'super_admin'] as never }, isActive: true },
        select: { id: true },
      });
      for (const a of admins) {
        await this.notify
          .createInAppFor(CTN_DELIVERY_STUCK, a.id, title, body, 'ctn_outbox', '/ctn-delivery')
          .catch(() => {});
      }
    } catch (err) {
      this.logger.warn(`Could not announce stuck CTN events: ${String(err).slice(0, 200)}`);
    }
  }

  /** Counts by status, plus the oldest event that gave up and why. */
  async queueSummary(): Promise<QueueSummary> {
    const grouped = await this.prisma.ctnOutbox.groupBy({
      by: ['status'],
      _count: { _all: true },
    });
    const counts = grouped.map((g) => ({ status: g.status, count: g._count._all }));
    const oldest = await this.prisma.ctnOutbox.findFirst({
      where: { status: STUCK },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true, lastError: true },
    });
    return summarise(counts, oldest);
  }

  /**
   * The events that gave up, newest first.
   *
   * The payload is deliberately left out: an operator needs to know which agency
   * event is stuck and why, not to read the body, and the list is shown on a
   * screen rather than used to reconstruct a delivery.
   */
  async listStuck(limit = 100): Promise<{
    id: string; eventType: string; attempts: number; lastError: string;
    createdAt: string; agencyId: string | null;
  }[]> {
    const rows = await this.prisma.ctnOutbox.findMany({
      where: { status: STUCK },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(limit, 1), 500),
      select: { id: true, eventType: true, attempts: true, lastError: true, createdAt: true, payload: true },
    });
    return rows.map((r) => ({
      id: r.id,
      eventType: r.eventType,
      attempts: r.attempts,
      lastError: shortError(r.lastError),
      createdAt: r.createdAt.toISOString(),
      agencyId: (r.payload as { agencyId?: string } | null)?.agencyId ?? null,
    }));
  }

  /**
   * Puts events back in the queue.
   *
   * With no ids, every event that gave up. A retry only moves a dead letter —
   * see `retryPlan` — so pressing it cannot disturb an event that is still on
   * its backoff. The sweep picks the rows up within thirty seconds; nothing is
   * sent from here, so one button cannot bypass the `outboundConfigured` check.
   */
  async retry(ids?: string[]): Promise<{ retried: number; skipped: number }> {
    const rows = await this.prisma.ctnOutbox.findMany({
      where: ids?.length ? { id: { in: ids } } : { status: STUCK },
      select: { id: true, status: true },
    });
    const { retry, skipped } = retryPlan(rows);
    if (retry.length) {
      await this.prisma.ctnOutbox.updateMany({
        where: { id: { in: retry } },
        data: { ...RETRY_PATCH, nextAttemptAt: new Date() },
      });
      this.logger.log(`CTN delivery: ${retry.length} event(s) queued again by an operator`);
    }
    return { retried: retry.length, skipped: skipped.length };
  }
}
