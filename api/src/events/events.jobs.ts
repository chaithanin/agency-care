import { Injectable, Logger } from '@nestjs/common';
import { Cron, Interval } from '@nestjs/schedule';
import { CatchCron } from '../common/catch-cron';
import { EventsSenderService } from './sender.service';
import { eventsEnabled } from './events.enabled';
import { eventsTablesReady } from './events.migrations';

/** In-process schedulers (Agency Care already runs min-instances=1 for its own @Cron). Every job is a no-op unless EVENTS_ENABLED=1. */
@Injectable()
export class EventsJobs {
  private log = new Logger('EventsJobs');
  private busy = false;
  constructor(private sender: EventsSenderService) {}

  @Interval(10_000)
  async deliver() {
    if (!eventsEnabled() || !eventsTablesReady() || this.busy) return;
    this.busy = true;
    try { await this.sender.runOnce(); } catch (e) { this.log.error(`delivery pass failed: ${(e as Error).message}`); } finally { this.busy = false; }
  }

  @Cron('0 */10 * * * *')
  @CatchCron({ everySeconds: 600 })
  async schedule() {
    if (!eventsEnabled() || !eventsTablesReady()) return;
    try {
      const [r, t] = [await this.sender.scheduleReminders(), await this.sender.scheduleThankYous()];
      if (r || t) this.log.log(`queued ${r} reminders, ${t} thank-yous`);
    } catch (e) { this.log.error(`scheduling failed: ${(e as Error).message}`); }
  }
}
