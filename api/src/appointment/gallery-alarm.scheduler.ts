import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { OutboxService } from '../notification-outbox/outbox.service';
import { PrismaService } from '../prisma/prisma.service';
import { GalleryAppointmentService } from './gallery-appointment.service';
import { describeError } from '../common/swallow';
import { CatchCron } from '../common/catch-cron';

/**
 * The 15-minute alarm for gallery appointments — so whoever booked it and everyone assigned can be
 * ready before the customer arrives. In-app and LINE, following each person's notification settings
 * (Notification Settings → Appointments).
 *
 * It checks every minute: "15 minutes before" cannot be hit reliably by a job that runs every 15.
 * An appointment is alarmed once for each start time — the outbox claims (event, person, refId)
 * before sending, and the refId carries the start time, so a postponed appointment is alarmed again
 * for its new time and nothing is ever sent twice.
 *
 * Only gallery appointments are alarmed here. The old 1-day / 2-hour / 30-minute LINE reminders
 * (ReminderService.appointmentReminders) keep running for every appointment, as before.
 *
 * It waits for the boot-time migrations (PrismaService.migrationsDone) — on a fresh instance they
 * can take a minute, and until then columns such as appointments.meeting_mode may not exist yet.
 *
 * Kill switch: APPOINTMENT_ALARM_DISABLED=true.
 */
@Injectable()
export class GalleryAlarmScheduler {
  private readonly logger = new Logger(GalleryAlarmScheduler.name);
  private running = false;

  constructor(
    private appointments: GalleryAppointmentService,
    private outbox: OutboxService,
    private prisma: PrismaService,
  ) {}

  @Cron('* * * * *', { timeZone: 'Asia/Bangkok' })
  @CatchCron()
  async everyMinute() {
    if (process.env.APPOINTMENT_ALARM_DISABLED === 'true') return;
    // a fresh instance is still migrating — skip quietly, the next minute will pick it up
    if (!this.prisma.migrationsDone) return;
    // a slow run must not overlap the next one (the outbox would dedupe anyway; this saves the queries)
    if (this.running) return;
    this.running = true;
    try {
      await this.run();
    } catch (e) {
      this.logger.warn(`appointment alarm run failed: ${describeError(e)}`);
    } finally {
      this.running = false;
    }
  }

  /** Split out so it can be run by hand or from a test with a fixed clock. */
  async run(now = new Date()): Promise<{ appointments: number; notices: number }> {
    const due = await this.appointments.dueAlarms(now);
    let notices = 0;
    for (const d of due) {
      notices += await this.outbox.emit('appointment_alarm', d.recipients, d.message);
    }
    if (due.length) this.logger.log(`appointment alarm: ${due.length} appointment(s), ${notices} notice(s) attempted`);
    return { appointments: due.length, notices };
  }
}
