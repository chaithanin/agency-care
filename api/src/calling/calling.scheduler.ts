import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CallingService } from './calling.service';
import { SureMdmClient } from './suremdm.client';
import { CatchCron } from '../common/catch-cron';

/**
 * Scheduled SureMDM call-log pull.
 * Runs every hour on the hour, 08:00–16:00 Asia/Bangkok, every day (9 runs/day).
 * Inert until the SUREMDM_* env vars are set; kill-switch: SUREMDM_SYNC_DISABLED=1.
 * Requires min-instances=1 so the in-process cron actually fires (see realtime memory).
 */
@Injectable()
export class CallingScheduler {
  private readonly logger = new Logger('CallingScheduler');

  constructor(private readonly svc: CallingService, private readonly sure: SureMdmClient) {}

  @Cron('0 0 8-16 * * *', { name: 'suremdm-hourly-sync', timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async hourlySync(): Promise<void> {
    if (process.env.SUREMDM_SYNC_DISABLED === '1') return;
    if (!this.sure.connected) {
      this.logger.debug('SureMDM not connected (env not set) — skipping scheduled sync');
      return;
    }
    /**
     * Credentials already refused by SureMDM: skip without calling out, and without logging again.
     *
     * The client logged the reason and the remedy once when it latched. Repeating it hourly is what
     * produced 120 identical lines over five days and buried every other signal — and the retry
     * could not have succeeded, because Cloud Run keeps the rejected password until a new instance
     * starts. The state stays visible on `GET /calling/suremdm/status`.
     */
    if (this.sure.credentialsRejected) {
      this.logger.debug('SureMDM credentials were refused — paused until the next deploy');
      return;
    }
    try {
      const r = await this.svc.syncFromSureMdm();
      this.logger.log(
        `SureMDM scheduled sync: ${r.created} new, ${r.updated} updated from ${r.devices} device(s) (${r.total} logs scanned)`,
      );
    } catch (e) {
      this.logger.warn(`SureMDM scheduled sync failed: ${String(e).slice(0, 200)}`);
    }
  }
}
