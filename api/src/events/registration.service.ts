import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TicketsService } from './tickets.service';
import { EventsNotifyService } from './notify.service';
import { confirmationMessage, qrImageUrl, ticketsUrl } from './messages';
import { PDPA_VERSION, bad, conflict, newId, normEmail, normPhone, notFound, randomToken, sha256 } from './events.util';

type Tx = Prisma.TransactionClient;

export type Companion = { name: string; phone?: string | null };
export type RegisterInput = {
  eventId: string;
  fullName: string; phone?: string | null; email?: string | null;
  categoryId?: string | null; company?: string | null; agency?: string | null; agencyId?: string | null; salesOwnerId?: string | null;
  companions?: (string | Companion)[]; notes?: string | null; customAnswers?: Record<string, unknown>;
  pdpaAccepted: boolean; marketingConsent?: boolean;          // marketing consent is SEPARATE from registration consent
  channel: 'liff' | 'web' | 'walkin' | 'admin';
  line?: { userId: string; displayName?: string };
  invitationId?: string | null;
  bypassWindow?: boolean;       // staff-assisted channels ignore the public registration window (never capacity)
  forceConfirm?: boolean;       // walk-ins skip approval
};
export type RegisterResult = {
  registrationId: string; status: 'pending' | 'confirmed' | 'waitlisted'; accessKey: string; guestId: string;
  attendees: { id: string; name: string; ticketToken?: string }[];
};

@Injectable()
export class RegistrationService {
  private log = new Logger('Registration');
  constructor(private prisma: PrismaService, private tickets: TicketsService, private notify: EventsNotifyService) {}

  /** Seats held = active attendees of pending/confirmed registrations. */
  seatsUsed(db: Tx | PrismaService, eventId: string) {
    return db.evtAttendee.count({ where: { eventId, active: true, registration: { status: { in: ['pending', 'confirmed'] } } } });
  }

  private async findOrCreateGuest(tx: Tx, p: RegisterInput): Promise<string> {
    const phoneNorm = normPhone(p.phone), emailNorm = normEmail(p.email);
    let guestId: string | undefined;
    if (p.line) guestId = (await tx.evtLineLink.findUnique({ where: { lineUserId: p.line.userId } }))?.guestId;
    if (!guestId && (phoneNorm || emailNorm)) {
      const found = await tx.evtGuest.findMany({ where: { OR: [...(phoneNorm ? [{ phoneNorm }] : []), ...(emailNorm ? [{ emailNorm }] : [])] } });
      // prefer phone match; a conflicting email match is NOT merged automatically (needs staff review)
      guestId = (found.find((g) => g.phoneNorm === phoneNorm) ?? found[0])?.id;
    }
    const consent = p.marketingConsent !== undefined ? { marketingConsent: p.marketingConsent, marketingConsentAt: new Date() } : {};
    if (guestId) {
      const g = await tx.evtGuest.findUniqueOrThrow({ where: { id: guestId } });
      // fill blanks, never overwrite curated data silently
      await tx.evtGuest.update({ where: { id: guestId }, data: {
        phone: g.phone ?? p.phone ?? null, phoneNorm: g.phoneNorm ?? phoneNorm, email: g.email ?? p.email ?? null, emailNorm: g.emailNorm ?? emailNorm,
        company: g.company ?? p.company ?? null, agency: g.agency ?? p.agency ?? null, agencyId: g.agencyId ?? p.agencyId ?? null, ...consent,
      } });
      return guestId;
    }
    // ON CONFLICT DO NOTHING: a unique violation inside a Postgres transaction would otherwise abort the whole transaction
    const id = newId();
    const ins = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO evt_guests (id, full_name, phone, phone_norm, email, email_norm, company, agency, agency_id, marketing_consent, marketing_consent_at, updated_at)
      VALUES (${id}, ${p.fullName}, ${p.phone ?? null}, ${phoneNorm}, ${p.email ?? null}, ${emailNorm}, ${p.company ?? null}, ${p.agency ?? null}, ${p.agencyId ?? null},
              ${!!(consent as any).marketingConsent}, ${(consent as any).marketingConsentAt ?? null}, now())
      ON CONFLICT DO NOTHING RETURNING id`;
    if (ins[0]) return ins[0].id;
    // lost a race on the unique phone/email index: re-read the winner
    const w = await tx.evtGuest.findFirst({ where: { OR: [...(phoneNorm ? [{ phoneNorm }] : []), ...(emailNorm ? [{ emailNorm }] : [])] } });
    if (!w) throw new Error('GUEST_RESOLVE_FAILED');
    return w.id;
  }

  /**
   * The core registration transaction. Locks the event row so capacity reservation is serialised per event,
   * which makes over-booking impossible even with many simultaneous registrations.
   */
  async register(p: RegisterInput): Promise<RegisterResult> {
    if (!p.pdpaAccepted) throw bad('PDPA_REQUIRED', 'PDPA acknowledgement is required');
    if (!p.phone && !p.email) throw bad('CONTACT_REQUIRED', 'Phone or email is required');
    const companions: Companion[] = (p.companions ?? []).map((c) => (typeof c === 'string' ? { name: c, phone: null } : c))
      .map((c) => ({ name: c.name.trim(), phone: c.phone?.trim() || null })).filter((c) => c.name);

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM evt_events WHERE id = ${p.eventId} FOR UPDATE`;
      const ev = await tx.evtEvent.findUnique({ where: { id: p.eventId } });
      if (!ev) throw notFound('EVENT');
      const now = new Date();
      if (!p.bypassWindow) {
        if (ev.status !== 'published') throw conflict('REGISTRATION_CLOSED', 'Registration is not open for this event');
        if (ev.registrationStartsAt && now < ev.registrationStartsAt) throw conflict('REGISTRATION_NOT_STARTED');
        if (ev.registrationDeadline && now > ev.registrationDeadline) throw conflict('REGISTRATION_CLOSED', 'Registration deadline passed');
      } else if (['cancelled', 'completed', 'draft'].includes(ev.status)) throw conflict('EVENT_NOT_ACTIVE');
      if (companions.length > ev.maxCompanions) throw bad('TOO_MANY_COMPANIONS', `Max ${ev.maxCompanions} companions`);
      for (const f of (ev.customFields as any[]) ?? []) {
        const v = p.customAnswers?.[f.key];
        if (f.required && (v === undefined || v === '' || v === false || v === null)) throw bad('CUSTOM_FIELD_REQUIRED', `${f.key} is required`, { field: f.key });
      }
      if (p.categoryId) {
        const c = await tx.evtCategory.findFirst({ where: { id: p.categoryId, OR: [{ eventId: ev.id }, { eventId: null }] } });
        if (!c) throw bad('INVALID_CATEGORY');
      }

      const guestId = await this.findOrCreateGuest(tx, p);
      if (p.line) {
        await tx.$executeRaw`INSERT INTO evt_line_links (id, line_user_id, guest_id, display_name) VALUES (${newId()}, ${p.line.userId}, ${guestId}, ${p.line.displayName ?? null}) ON CONFLICT DO NOTHING`;
      }

      // duplicate detection: one live registration per guest per event
      const existing = await tx.evtRegistration.findUnique({ where: { eventId_guestId: { eventId: ev.id, guestId } } });
      if (existing && !['cancelled', 'rejected'].includes(existing.status)) {
        throw conflict('ALREADY_REGISTERED', 'This guest is already registered for this event', { registrationId: existing.id, status: existing.status });
      }

      const need = 1 + companions.length;
      const used = await this.seatsUsed(tx, ev.id);
      let status: RegisterResult['status'];
      if (used + need > ev.capacity) {
        if (!ev.waitlistEnabled) throw conflict('EVENT_FULL', 'Event is full', { seatsLeft: Math.max(0, ev.capacity - used) });
        status = 'waitlisted';
      } else status = ev.requireApproval && !p.forceConfirm ? 'pending' : 'confirmed';

      const accessKey = randomToken(18);
      const inv = await tx.evtInvitation.findUnique({ where: { eventId_guestId: { eventId: ev.id, guestId } } });
      const values = {
        categoryId: p.categoryId ?? inv?.categoryId ?? null, channel: p.channel, status, salesOwnerId: p.salesOwnerId ?? inv?.salesOwnerId ?? null,
        agency: p.agency ?? null, company: p.company ?? null, notes: p.notes ?? null, customAnswers: (p.customAnswers ?? {}) as Prisma.InputJsonValue,
        companionsCount: companions.length, pdpaAcceptedAt: now, pdpaVersion: PDPA_VERSION, marketingConsent: !!p.marketingConsent,
        accessTokenHash: sha256(accessKey), invitationId: p.invitationId ?? inv?.id ?? null,
      };
      let regId: string, maxSeq = -1;
      if (existing) { // re-registration after cancel/reject: reuse the row, retire old attendees
        regId = existing.id;
        await tx.evtRegistration.update({ where: { id: regId }, data: values });
        const old = await tx.evtAttendee.findMany({ where: { registrationId: regId }, select: { id: true, seq: true } });
        maxSeq = old.reduce((m, x) => Math.max(m, x.seq), -1);
        if (old.length) {
          await tx.evtAttendee.updateMany({ where: { registrationId: regId }, data: { active: false } });
          await tx.evtTicket.updateMany({ where: { attendeeId: { in: old.map((o) => o.id) }, status: 'active' }, data: { status: 'cancelled' } });
        }
      } else regId = (await tx.evtRegistration.create({ data: { eventId: ev.id, guestId, ...values }, select: { id: true } })).id;

      const people: Companion[] = [{ name: p.fullName, phone: null }, ...companions];
      const names = people.map((x) => x.name);
      const attendees: RegisterResult['attendees'] = [];
      for (let i = 0; i < names.length; i++) {
        const a = await tx.evtAttendee.create({ data: { registrationId: regId, eventId: ev.id, name: names[i], phone: people[i].phone, isPrimary: i === 0, seq: maxSeq + 1 + i }, select: { id: true } });
        const out: RegisterResult['attendees'][number] = { id: a.id, name: names[i] };
        if (status === 'confirmed') out.ticketToken = (await this.tickets.issue(tx, ev.id, a.id)).token; // individual ticket per attendee
        attendees.push(out);
      }
      if (inv && ['invited', 'delivered', 'rsvp'].includes(inv.status)) {
        await tx.evtInvitation.update({ where: { id: inv.id }, data: { status: 'registered', registeredAt: now } });
      }
      return { registrationId: regId, status, accessKey, guestId, attendees };
    }, { timeout: 30_000, maxWait: 30_000 });

    // best-effort, after commit: a LINE problem must never fail or roll back a registration
    if (result.status === 'confirmed' && p.channel !== 'walkin') {
      void this.sendConfirmation(result.registrationId, result.guestId, p.eventId, result.accessKey, 'register')
        .catch((e) => this.log.warn(`confirmation not queued: ${e?.message}`));
    }
    return result;
  }

  /** Queues the "you are registered" LINE message (only for guests who linked LINE). Idempotent per registration + reason. */
  async sendConfirmation(registrationId: string, guestId: string, eventId: string, accessKey: string, reason: string) {
    const ev = await this.prisma.evtEvent.findUnique({ where: { id: eventId } });
    if (!ev) return false;
    const atts = await this.prisma.evtAttendee.findMany({ where: { registrationId, active: true, tickets: { some: { status: 'active' } } }, orderBy: { seq: 'asc' }, select: { id: true, name: true } });
    const cards = atts.map((a) => ({ name: a.name, qrUrl: qrImageUrl(registrationId, a.id, accessKey) }));
    return this.notify.enqueueForGuest(this.prisma, guestId, {
      eventId, kind: 'confirmation', dedupeKey: `confirm:${registrationId}:${reason}`,
      messages: confirmationMessage(ev, ticketsUrl(registrationId, accessKey), undefined, cards),
    });
  }

  /** Approval/promotion happen without the guest present, so issue a fresh access key (only its hash is stored) for the ticket link. */
  private async rotateKeyAndConfirm(registrationId: string, guestId: string, eventId: string, reason: string) {
    const key = randomToken(18);
    await this.prisma.evtRegistration.update({ where: { id: registrationId }, data: { accessTokenHash: sha256(key) } });
    await this.sendConfirmation(registrationId, guestId, eventId, key, reason);
  }

  /** Moves waitlisted registrations in (oldest first) whenever seats free up. Returns how many were promoted. */
  async promoteWaitlist(eventId: string): Promise<{ id: string; guestId: string }[]> {
    const promoted: { id: string; guestId: string }[] = [];
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM evt_events WHERE id = ${eventId} FOR UPDATE`;
      const ev = await tx.evtEvent.findUnique({ where: { id: eventId } });
      if (!ev || !ev.waitlistEnabled) return;
      const wl = await tx.evtRegistration.findMany({ where: { eventId, status: 'waitlisted' }, orderBy: { createdAt: 'asc' } });
      let used = await this.seatsUsed(tx, eventId);
      for (const w of wl) {
        const att = await tx.evtAttendee.findMany({ where: { registrationId: w.id, active: true } });
        if (used + att.length > ev.capacity) break; // keep FIFO fairness
        const status = ev.requireApproval ? 'pending' : 'confirmed';
        await tx.evtRegistration.update({ where: { id: w.id }, data: { status } });
        if (status === 'confirmed') for (const a of att) await this.tickets.issue(tx, eventId, a.id);
        used += att.length; promoted.push({ id: w.id, guestId: w.guestId });
      }
    }, { timeout: 30_000 });
    for (const w of promoted) {
      const r = await this.prisma.evtRegistration.findUnique({ where: { id: w.id }, select: { status: true } });
      if (r?.status === 'confirmed') {
        await this.rotateKeyAndConfirm(w.id, w.guestId, eventId, 'promoted').catch((e) => this.log.warn(`promotion notice not queued: ${e?.message}`));
      }
    }
    return promoted;
  }

  async cancel(registrationId: string) {
    const eventId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM evt_registrations WHERE id = ${registrationId} FOR UPDATE`;
      const reg = await tx.evtRegistration.findUnique({ where: { id: registrationId } });
      if (!reg) throw notFound('REGISTRATION');
      if (reg.status === 'cancelled') return reg.eventId;
      const checked = await tx.evtAttendance.findFirst({ where: { result: 'SUCCESS', attendee: { registrationId } }, select: { id: true } });
      if (checked) throw conflict('ALREADY_ATTENDED', 'Cannot cancel after check-in');
      await tx.evtRegistration.update({ where: { id: registrationId }, data: { status: 'cancelled' } });
      const atts = await tx.evtAttendee.findMany({ where: { registrationId }, select: { id: true } });
      if (atts.length) await tx.evtTicket.updateMany({ where: { attendeeId: { in: atts.map((a) => a.id) }, status: 'active' }, data: { status: 'cancelled' } });
      return reg.eventId;
    });
    await this.promoteWaitlist(eventId);
    return eventId;
  }

  async approve(registrationId: string) {
    const out = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM evt_registrations WHERE id = ${registrationId} FOR UPDATE`;
      const reg = await tx.evtRegistration.findUnique({ where: { id: registrationId } });
      if (!reg) throw notFound('REGISTRATION');
      if (reg.status !== 'pending') throw conflict('NOT_PENDING');
      await tx.evtRegistration.update({ where: { id: registrationId }, data: { status: 'confirmed' } });
      const atts = await tx.evtAttendee.findMany({ where: { registrationId, active: true } });
      for (const a of atts) await this.tickets.issue(tx, reg.eventId, a.id);
      return { eventId: reg.eventId, guestId: reg.guestId };
    });
    await this.rotateKeyAndConfirm(registrationId, out.guestId, out.eventId, 'approved').catch((e) => this.log.warn(`approval notice not queued: ${e?.message}`));
    return out;
  }
}
