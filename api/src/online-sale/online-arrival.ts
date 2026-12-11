import { Injectable, Logger, Module } from '@nestjs/common';
import { describeError } from '../common/swallow';

type ArrivalHandler = (leadIds: string[]) => Promise<unknown>;

/**
 * The one call every intake makes once it has made a NEW online customer (2026-12-10): Meta Lead Ads,
 * WhatsApp, Facebook and Instagram messages (the Unified Inbox's intake), the Zoho sync and the
 * respond.io sync. Today it hands them to the online-lead rules (lead-rules.service.ts), which give
 * them a seller when the managers have switched the rules to Automatic. With the rules off, which is
 * the default, nothing happens.
 *
 * Called AFTER the customer and what they wrote are saved (and after any transaction they were made in
 * is committed), because the rules read both. It never throws and never makes the intake wait: a
 * webhook answers Meta at once, and a lead the rules could not give stays in "No seller yet" for a
 * person, as it did before. The work runs one call after another, so two leads arriving together are
 * counted for the fair share one at a time and do not both go to the same person.
 *
 * A module of its own that depends on nothing, so the intakes can import it without a circle.
 */
@Injectable()
export class OnlineArrival {
  private readonly logger = new Logger(OnlineArrival.name);
  private handler: ArrivalHandler | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  /** Who handles the new customers. One handler; a second one replaces the first. */
  handle(fn: ArrivalHandler) { this.handler = fn; }

  /** New online customers. The promise is for tests: callers do not wait for it. */
  arrived(ids: Array<string | null | undefined>): Promise<void> {
    const leadIds = [...new Set(ids.filter((x): x is string => typeof x === 'string' && x !== ''))];
    const fn = this.handler;
    if (!leadIds.length || !fn) return Promise.resolve();
    const run = this.queue.then(() => fn(leadIds)).then(
      () => undefined,
      (e) => { this.logger.warn(`New online leads not handed to the rules (${leadIds.length}): ${describeError(e)}`); },
    );
    this.queue = run;
    return run;
  }
}

@Module({ providers: [OnlineArrival], exports: [OnlineArrival] })
export class OnlineArrivalModule {}
