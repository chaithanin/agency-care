import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import QRCode from 'qrcode';
import { PrismaService } from '../prisma/prisma.service';
import { decrypt, encrypt, randomToken, sha256, TOKEN_PREFIX, notFound } from './events.util';

export type Db = PrismaService | Prisma.TransactionClient;

@Injectable()
export class TicketsService {
  constructor(private prisma: PrismaService) {}

  /** Ticket expiry: settings.qrRules.validUntil, else event end + 1 day. The QR never encodes personal data. */
  async expiry(db: Db, eventId: string): Promise<Date> {
    const ev = await db.evtEvent.findUnique({ where: { id: eventId }, select: { endsAt: true, settings: true } });
    if (!ev) throw notFound('EVENT');
    const until = (ev.settings as any)?.qrRules?.validUntil as string | undefined;
    return until ? new Date(until) : new Date(ev.endsAt.getTime() + 86_400_000);
  }

  /** Issues one individual ticket: 192-bit secret, only the SHA-256 is used for lookup, AES-GCM copy lets the owner re-display it. */
  async issue(db: Db, eventId: string, attendeeId: string, version = 1) {
    const token = TOKEN_PREFIX + randomToken(24);
    const t = await db.evtTicket.create({
      data: { eventId, attendeeId, tokenHash: sha256(token), tokenEnc: encrypt(token), version, expiresAt: await this.expiry(db, eventId) },
      select: { id: true },
    });
    return { id: t.id, token };
  }

  async reissue(db: Db, attendeeId: string) {
    const all = await db.evtTicket.findMany({ where: { attendeeId }, orderBy: { version: 'desc' } });
    if (!all.length) throw notFound('TICKET');
    const cur = all.find((t) => t.status === 'active');
    if (cur) await db.evtTicket.update({ where: { id: cur.id }, data: { status: 'revoked' } });
    return this.issue(db, all[0].eventId, attendeeId, all[0].version + 1);
  }

  async revoke(ticketId: string) {
    const r = await this.prisma.evtTicket.updateMany({ where: { id: ticketId, status: 'active' }, data: { status: 'revoked' } });
    return r.count > 0;
  }

  /** QR images for the owner's "my tickets" page. */
  /** PNG of one attendee's active ticket. The caller proves ownership with the registration access key (checked by the controller). */
  async qrPng(registrationId: string, attendeeId: string): Promise<Buffer | null> {
    const t = await this.prisma.evtTicket.findFirst({ where: { attendeeId, status: 'active', attendee: { registrationId, active: true } } });
    return t ? QRCode.toBuffer(decrypt(t.tokenEnc), { margin: 2, width: 600, errorCorrectionLevel: 'M', type: 'png' }) : null;
  }

  async forRegistration(registrationId: string) {
    const atts = await this.prisma.evtAttendee.findMany({
      where: { registrationId, active: true }, orderBy: { seq: 'asc' },
      include: { tickets: { where: { status: 'active' }, take: 1 }, attendance: { where: { result: 'SUCCESS' }, take: 1 } },
    });
    return Promise.all(atts.map(async (a) => {
      const t = a.tickets[0];
      return {
        attendeeId: a.id, name: a.name, isPrimary: a.isPrimary, ticketId: t?.id ?? null, status: t?.status ?? 'none', expiresAt: t?.expiresAt ?? null,
        qrDataUrl: t ? await QRCode.toDataURL(decrypt(t.tokenEnc), { margin: 1, width: 360, errorCorrectionLevel: 'M' }) : null,
        checkedIn: a.attendance.length > 0,
      };
    }));
  }
}
