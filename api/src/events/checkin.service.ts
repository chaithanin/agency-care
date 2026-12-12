import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { EventsNotifyService } from './notify.service';
import { welcomeMessage } from './messages';
import { RegistrationService } from './registration.service';
import { NOT_CANCELLED, TOKEN_PREFIX, bad, newId, sha256 } from './events.util';

export type CheckinResult = 'SUCCESS' | 'ALREADY_CHECKED_IN' | 'INVALID_TICKET' | 'CANCELLED' | 'REVOKED' | 'WRONG_EVENT' | 'EXPIRED' | 'PENDING_VERIFICATION';
export const RESULT_COLOR: Record<CheckinResult, 'green' | 'red' | 'yellow'> = {
  SUCCESS: 'green', ALREADY_CHECKED_IN: 'red', INVALID_TICKET: 'red', CANCELLED: 'red', REVOKED: 'red', WRONG_EVENT: 'red', EXPIRED: 'red', PENDING_VERIFICATION: 'yellow',
};
export type Scan = { eventId: string; token?: string; attendeeId?: string; deviceId?: string | null; staffId?: string | null; method: 'qr' | 'manual' | 'walkin'; scannedAt?: Date; offline?: boolean };

const ATTENDEE_INCLUDE = { registration: { include: { guest: true } }, tickets: { where: { status: 'active' as const }, take: 1 } } satisfies Prisma.EvtAttendeeInclude;

@Injectable()
export class CheckinService {
  constructor(private prisma: PrismaService, private registration: RegistrationService, private notify?: EventsNotifyService) {}

  /** Writes one attendance row. Returns false when the partial unique index rejected it (a SUCCESS already exists). */
  private async insertAttendance(tx: Prisma.TransactionClient, s: Scan, result: string, attendeeId: string | null, ticketId: string | null, when: Date): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO evt_attendance (id, event_id, ticket_id, attendee_id, result, method, device_id, staff_id, offline, scanned_at)
      VALUES (${newId()}, ${s.eventId}, ${ticketId}, ${attendeeId}, ${result}, ${s.method}, ${s.deviceId ?? null}, ${s.staffId ?? null}, ${!!s.offline}, ${when})
      ON CONFLICT DO NOTHING RETURNING id`;
    return rows.length > 0;
  }

  async perform(s: Scan) {
    const when = s.scannedAt ?? new Date();
    const out = await this.prisma.$transaction(async (tx) => {
      const log = (result: CheckinResult, attendeeId: string | null, ticketId: string | null) => this.insertAttendance(tx, s, result, attendeeId, ticketId, when);

      // ---- resolve the attendee + ticket
      let att: Prisma.EvtAttendeeGetPayload<{ include: typeof ATTENDEE_INCLUDE }> | null = null;
      let ticket: Prisma.EvtTicketGetPayload<object> | null = null;
      if (s.token) {
        if (!s.token.startsWith(TOKEN_PREFIX)) { await log('INVALID_TICKET', null, null); return { result: 'INVALID_TICKET' as CheckinResult }; }
        ticket = await tx.evtTicket.findUnique({ where: { tokenHash: sha256(s.token) } });
        if (ticket) att = await tx.evtAttendee.findUnique({ where: { id: ticket.attendeeId }, include: ATTENDEE_INCLUDE });
      } else if (s.attendeeId) {
        att = await tx.evtAttendee.findUnique({ where: { id: s.attendeeId }, include: ATTENDEE_INCLUDE });
        ticket = att?.tickets[0] ?? null;
      } else throw bad('TOKEN_OR_ATTENDEE_REQUIRED');

      if (!att) { await log('INVALID_TICKET', null, null); return { result: 'INVALID_TICKET' as CheckinResult }; }
      const cat = att.registration.categoryId ? await tx.evtCategory.findUnique({ where: { id: att.registration.categoryId } }) : null;
      const info = { id: att.id, name: att.name, isPrimary: att.isPrimary, category: cat?.code ?? null, categoryName: cat ? { th: cat.nameTh, en: cat.nameEn } : null, company: att.registration.company };
      const a = att, t = ticket, reg = att.registration;
      const fail = async (result: CheckinResult) => { await log(result, a.id, t?.id ?? null); return { result, attendee: info }; };

      if ((t?.eventId ?? a.eventId) !== s.eventId) return fail('WRONG_EVENT');
      if (!a.active || reg.status === 'cancelled' || reg.status === 'rejected' || t?.status === 'cancelled') return fail('CANCELLED');
      if (reg.status === 'pending' || reg.status === 'waitlisted') return fail('PENDING_VERIFICATION');
      if (!t) return fail('INVALID_TICKET');
      if (t.status === 'revoked') return fail('REVOKED');
      const ev = await tx.evtEvent.findUnique({ where: { id: s.eventId }, select: { settings: true } });
      const qr = (ev?.settings as any)?.qrRules as { validFrom?: string } | undefined;
      if (t.expiresAt && when > t.expiresAt) return fail('EXPIRED');
      if (qr?.validFrom && when < new Date(qr.validFrom)) return fail('EXPIRED');

      // ---- THE atomic step: the partial unique index guarantees exactly ONE success per attendee, whatever the concurrency
      const won = await this.insertAttendance(tx, s, 'SUCCESS', a.id, t.id, when);
      if (!won) {
        const first = await tx.evtAttendance.findFirst({ where: { attendeeId: a.id, result: 'SUCCESS' }, select: { scannedAt: true, deviceId: true } });
        const dev = first?.deviceId ? await tx.evtDevice.findUnique({ where: { id: first.deviceId }, select: { name: true } }) : null;
        await log('ALREADY_CHECKED_IN', a.id, t.id);
        return { result: 'ALREADY_CHECKED_IN' as CheckinResult, attendee: info, firstCheckedInAt: first?.scannedAt, firstDevice: dev?.name };
      }
      // move the invitation journey to "checked in"
      await tx.evtInvitation.updateMany({
        where: { eventId: s.eventId, guestId: reg.guestId, status: { in: ['invited', 'delivered', 'rsvp', 'registered', 'no_show'] } },
        data: { status: 'checked_in', checkedInAt: when },
      });
      return { result: 'SUCCESS' as CheckinResult, attendee: info, checkedInAt: when };
    }, { timeout: 30_000, maxWait: 30_000 });
    if (out.result === 'SUCCESS' && this.notify) await this.sendWelcome(s.eventId, out as { attendee?: { id?: string; name?: string; isPrimary?: boolean } }).catch(() => undefined); // best-effort, never fails a check-in
    return { ...out, color: RESULT_COLOR[out.result] };
  }

  /** "Welcome to <event>" to the LINE of whoever registered (a companion's check-in names the companion). Once per attendee. */
  private async sendWelcome(eventId: string, out: { attendee?: { id?: string; name?: string; isPrimary?: boolean } }) {
    const attId = out.attendee?.id; if (!attId) return;
    const att = await this.prisma.evtAttendee.findUnique({ where: { id: attId }, include: { registration: true } });
    const ev = await this.prisma.evtEvent.findUnique({ where: { id: eventId } });
    if (!att || !ev) return;
    await this.notify!.enqueueForGuest(this.prisma, att.registration.guestId, { eventId, kind: 'welcome', messages: welcomeMessage(ev, att.isPrimary ? undefined : att.name), dedupeKey: `welcome:${att.id}` });
  }

  /** Offline sync: replay queued scans chronologically through the same atomic path (earliest wins; conflicts reported, never merged). */
  async sync(eventId: string, deviceId: string | null, staffId: string | null, scans: { token: string; scannedAt: string }[]) {
    const sorted = [...scans].sort((a, c) => a.scannedAt.localeCompare(c.scannedAt));
    const results = [];
    for (const s of sorted) {
      const at = new Date(s.scannedAt);
      const clamped = at.getTime() > Date.now() + 60_000 ? new Date() : at; // do not trust future timestamps
      results.push({ scannedAt: s.scannedAt, ...(await this.perform({ eventId, token: s.token, deviceId, staffId, method: 'qr', scannedAt: clamped, offline: true })) });
    }
    return { results, applied: results.filter((x) => x.result === 'SUCCESS').length, conflicts: results.filter((x) => x.result !== 'SUCCESS').length };
  }

  /** Walk-in: register (bypassing the public window, auto-confirmed) then check in. */
  async walkin(b: { eventId: string; fullName: string; phone: string; email?: string | null; categoryId?: string | null; company?: string | null; agency?: string | null;
    salesOwnerId?: string | null; companions?: string[]; notes?: string | null; marketingConsent?: boolean; deviceId?: string | null; staffId?: string | null; checkInCompanions?: boolean }) {
    const { deviceId, staffId, checkInCompanions = true, ...rest } = b;
    const reg = await this.registration.register({ ...rest, pdpaAccepted: true, channel: 'walkin', bypassWindow: true, forceConfirm: true });
    const checkins = [];
    for (const [i, a] of reg.attendees.entries()) {
      if (i === 0 || checkInCompanions) checkins.push(await this.perform({ eventId: b.eventId, attendeeId: a.id, deviceId, staffId, method: 'walkin' }));
    }
    return { registrationId: reg.registrationId, status: reg.status, attendees: reg.attendees.map((a) => ({ id: a.id, name: a.name })), checkins };
  }

  async stats(eventId: string) {
    const [r] = await this.prisma.$queryRaw<{ expected: number; checked_in: number; dup: number }[]>`
      SELECT count(*) FILTER (WHERE r.status = 'confirmed')::int AS expected,
             count(*) FILTER (WHERE r.status = 'confirmed' AND EXISTS (SELECT 1 FROM evt_attendance l WHERE l.attendee_id = ra.id AND l.result = 'SUCCESS'))::int AS checked_in,
             (SELECT count(*)::int FROM evt_attendance l WHERE l.event_id = ${eventId} AND l.result = 'ALREADY_CHECKED_IN' AND ${NOT_CANCELLED}) AS dup
      FROM evt_attendees ra JOIN evt_registrations r ON r.id = ra.registration_id WHERE ra.event_id = ${eventId} AND ra.active`;
    return { expected: r.expected, checkedIn: r.checked_in, duplicateAttempts: r.dup };
  }
}
