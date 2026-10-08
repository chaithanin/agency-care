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
