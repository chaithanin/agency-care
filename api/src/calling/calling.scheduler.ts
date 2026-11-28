import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CallingService } from './calling.service';
import { SureMdmClient } from './suremdm.client';
import { CatchCron } from '../common/catch-cron';
import { PrismaService } from '../prisma/prisma.service';
import { linkUnlinkedCalls, recordCallLinks } from './agency-phone-index';

/**
 * Scheduled SureMDM call-log pull.
 * Runs every hour on the hour, 08:00–16:00 Asia/Bangkok, every day (9 runs/day).
 * Inert until the SUREMDM_* env vars are set; kill-switch: SUREMDM_SYNC_DISABLED=1.
 * Requires min-instances=1 so the in-process cron actually fires (see realtime memory).
 */
@Injectable()
export class CallingScheduler {
  private readonly logger = new Logger('CallingScheduler');

  constructor(private readonly svc: CallingService, private readonly sure: SureMdmClient, private readonly prisma: PrismaService) {}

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
    /**
     * Then every call still without an agency, by the rule as it is NOW (2026-11-28). The sync only
     * re-reads what SureMDM returns, so a call from before a rule change - or from before an agency
     * got its number - stayed unlinked for good. Only `agency_id IS NULL` rows are written, and each
     * link is recorded in call_agency_backfill so it can be undone. Inside the leased job, so a
     * canary booting against the production database writes nothing.
     */
    try {
      const r = await linkUnlinkedCalls(this.prisma, (agencyId, ids) => recordCallLinks(this.prisma, agencyId, ids));
      if (r.linked) this.logger.log(`Calls linked to agencies after the sync: ${r.linked} of ${r.scanned} unlinked; ${r.shared} on a contested number`);
    } catch (e) {
      this.logger.warn(`linking unlinked calls failed: ${String(e).slice(0, 200)}`);
    }
  }
}
