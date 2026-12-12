import { Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { LineService } from '../notification/line.service';
import { NotificationGate } from '../notification-gate/notification-gate.service';
import { EventsNotifyService } from './notify.service';
import { reminderMessage, thankYouMessage, ticketsUrl } from './messages';
import { newId, randomToken, sha256 } from './events.util';

type Claimed = {
  id: string; event_id: string | null; guest_id: string | null; line_user_id: string; kind: string;
  payload: any[]; attempts: number; max_attempts: number; invitation_id: string | null;
};

/**
 * Delivers queued Events notifications through Agency Care's EXISTING LineService (same OA, same token, no new webhook).
 * Reliability: claim with FOR UPDATE SKIP LOCKED, exponential backoff, dead-letter after max attempts, stale-claim recovery,
 * and a daily push budget — the OA's monthly message quota is SHARED with Agency Care's own notifications.
 */
@Injectable()
export class EventsSenderService {
  private log = new Logger('EventsSender');
  constructor(private prisma: PrismaService, private line: LineService, private notify: EventsNotifyService, @Optional() private gate?: NotificationGate) {}

  private dailyBudget() { return Number(process.env.EVENTS_LINE_DAILY_BUDGET ?? 500); }

  async sentToday(): Promise<number> {
    const [r] = await this.prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM evt_notification_logs WHERE outcome = 'delivered' AND created_at >= date_trunc('day', now())`;
    return r.n;
  }

  /** One delivery pass. Returns counts; `deferred = -1` means the daily budget is spent (nothing is sent until tomorrow). */
  async runOnce(batch = 20): Promise<{ sent: number; failed: number; deferred: number }> {
    const out = { sent: 0, failed: 0, deferred: 0 };
    // Notification Center switch (admin-controlled, default OFF): while off, nothing is claimed or sent — rows stay queued.
    if (this.gate && !(await this.gate.isOn('events_line'))) { out.deferred = -2; return out; }
    const budget = this.dailyBudget() - (await this.sentToday());
    if (budget <= 0) { out.deferred = -1; return out; }
    const limit = Math.min(batch, budget);
    const rows = await this.prisma.$queryRaw<Claimed[]>`
      UPDATE evt_notifications SET status = 'sending', attempts = attempts + 1, run_after = now()
      WHERE id IN (SELECT id FROM evt_notifications
                   WHERE (status = 'pending' AND run_after <= now()) OR (status = 'sending' AND run_after < now() - interval '5 minutes')
                   ORDER BY run_after LIMIT ${limit} FOR UPDATE SKIP LOCKED)
      RETURNING id, event_id, guest_id, line_user_id, kind, payload, attempts, max_attempts, invitation_id`;
    for (const n of rows) {
      let ok = true, detail = '';
      if (!this.line.enabled) detail = 'LINE not configured (nothing sent)';
      else {
        for (const m of n.payload) {
          const pushed = m.type === 'flex' ? await this.line.pushFlex(n.line_user_id, m.altText ?? 'Event', m.contents) : await this.line.pushText(n.line_user_id, String(m.text ?? ''));
          if (!pushed) { ok = false; detail = 'LINE push failed'; break; }
        }
      }
      const outcome = !this.line.enabled ? 'mock' : ok ? 'delivered' : 'failed';
      await this.prisma.$executeRaw`
        INSERT INTO evt_notification_logs (id, queue_id, event_id, guest_id, kind, outcome, detail)
        VALUES (${newId()}, ${n.id}, ${n.event_id}, ${n.guest_id}, ${n.kind}, ${outcome}, ${detail || null})`;
      if (ok) {
        await this.prisma.$executeRaw`UPDATE evt_notifications SET status = 'sent', last_error = NULL WHERE id = ${n.id}`;
        if (n.kind === 'invitation' && n.invitation_id && this.line.enabled) {
          await this.prisma.$executeRaw`
            UPDATE evt_invitations SET delivered_at = now(), status = CASE WHEN status = 'invited' THEN 'delivered' ELSE status END WHERE id = ${n.invitation_id}`;
        }
        out.sent++;
      } else {
        const dead = n.attempts >= n.max_attempts;
        const backoffMin = Math.min(60, 2 ** n.attempts); // 2, 4, 8, 16, 32, 60 minutes
        await this.prisma.$executeRaw`
          UPDATE evt_notifications SET status = ${dead ? 'dead' : 'pending'}, last_error = ${detail}, run_after = now() + (${backoffMin} * interval '1 minute') WHERE id = ${n.id}`;
        out.failed++;
      }
    }
    return out;
  }

  /** Reminder (default 24 h before start, settings.reminderHoursBefore) for confirmed registrants who linked LINE. */
  async scheduleReminders(): Promise<number> {
    const rows = await this.prisma.$queryRaw<{ id: string; guest_id: string; event_id: string }[]>`
      SELECT r.id, r.guest_id, r.event_id FROM evt_registrations r JOIN evt_events e ON e.id = r.event_id
      WHERE r.status = 'confirmed' AND e.status = 'published'
        AND e.starts_at > now() AND e.starts_at <= now() + (coalesce((e.settings->>'reminderHoursBefore')::int, 24) * interval '1 hour')
        AND NOT EXISTS (SELECT 1 FROM evt_notifications n WHERE n.dedupe_key = 'reminder:' || r.id)`;
    let queued = 0;
    for (const r of rows) {
      if (!(await this.prisma.evtLineLink.findFirst({ where: { guestId: r.guest_id, followed: true }, select: { id: true } }))) continue;
      const ev = await this.prisma.evtEvent.findUnique({ where: { id: r.event_id } });
      if (!ev) continue;
      const key = randomToken(18); // fresh key so the ticket link works without the guest being present (only its hash is stored)
      await this.prisma.evtRegistration.update({ where: { id: r.id }, data: { accessTokenHash: sha256(key) } });
      if (await this.notify.enqueueForGuest(this.prisma, r.guest_id, { eventId: r.event_id, kind: 'reminder', messages: reminderMessage(ev, ticketsUrl(r.id, key)), dedupeKey: `reminder:${r.id}` })) queued++;
    }
    return queued;
  }

  /** Thank-you for guests who actually attended, within 48 h after the event completed. */
  async scheduleThankYous(): Promise<number> {
    const rows = await this.prisma.$queryRaw<{ guest_id: string; event_id: string }[]>`
      SELECT DISTINCT r.guest_id, r.event_id FROM evt_registrations r JOIN evt_events e ON e.id = r.event_id
      JOIN evt_attendees ra ON ra.registration_id = r.id JOIN evt_attendance a ON a.attendee_id = ra.id AND a.result = 'SUCCESS'
      WHERE e.status = 'completed' AND e.ends_at > now() - interval '48 hours' AND r.status = 'confirmed'`;
    let queued = 0;
    for (const r of rows) {
      const ev = await this.prisma.evtEvent.findUnique({ where: { id: r.event_id } });
      if (ev && (await this.notify.enqueueForGuest(this.prisma, r.guest_id, { eventId: r.event_id, kind: 'thankyou', messages: thankYouMessage(ev), dedupeKey: `thanks:${r.event_id}:${r.guest_id}` }))) queued++;
    }
    return queued;
  }
}
