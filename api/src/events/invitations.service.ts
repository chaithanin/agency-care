import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RequestUser } from '../common/current-user.decorator';
import { EventsNotifyService } from './notify.service';
import { invitationMessage, eventUrl } from './messages';
import { ownerScope } from './events.scope';
import { bad, forbidden, newId, normEmail, normPhone, notFound } from './events.util';
import { str } from './events.dto';

export type Invitee = { guestId?: string; fullName?: string; phone?: string; email?: string; company?: string; categoryId?: string | null; categoryCode?: string };
export const RSVP = ['yes', 'no', 'maybe'] as const;

@Injectable()
export class InvitationsService {
  constructor(private prisma: PrismaService, private notify: EventsNotifyService) {}

  async create(eventId: string, i: Invitee, ownerId: string | null, send: boolean) {
    let guestId = i.guestId;
    if (!guestId) {
      if (!i.fullName || (!i.phone && !i.email)) throw bad('INVITEE_REQUIRED', 'guestId or name + phone/email required');
      const pn = normPhone(i.phone), en = normEmail(i.email);
      const found = await this.prisma.evtGuest.findFirst({ where: pn ? { phoneNorm: pn } : { emailNorm: en! } });
      guestId = found?.id;
      if (!guestId) {
        const ins = await this.prisma.$queryRaw<{ id: string }[]>`
          INSERT INTO evt_guests (id, full_name, phone, phone_norm, email, email_norm, company, updated_at)
          VALUES (${newId()}, ${i.fullName}, ${i.phone ?? null}, ${pn}, ${i.email ?? null}, ${en}, ${i.company ?? null}, now())
          ON CONFLICT DO NOTHING RETURNING id`;
        guestId = ins[0]?.id;
      }
      if (!guestId) throw bad('INVITEE_CONFLICT', 'phone/email belongs to another guest');
    }
    const dup = await this.prisma.evtInvitation.findUnique({ where: { eventId_guestId: { eventId, guestId } } });
    if (dup) return { id: dup.id, duplicate: true as const, guestId };
    const ev = await this.prisma.evtEvent.findUnique({ where: { id: eventId } });
    if (!ev) throw notFound('EVENT');
    const inv = await this.prisma.evtInvitation.create({ data: { eventId, guestId, salesOwnerId: ownerId, categoryId: i.categoryId ?? null } });
    let queued = false;
    if (send) queued = await this.notify.enqueueForGuest(this.prisma, guestId, { eventId, kind: 'invitation', messages: invitationMessage(ev, inv.id), invitationId: inv.id, dedupeKey: `invite:${inv.id}` });
    return { id: inv.id, duplicate: false as const, guestId, inviteUrl: eventUrl(ev.slug, inv.id), queuedViaLine: queued };
  }

  async list(u: RequestUser, eventId: string, status?: string) {
    const scope = await ownerScope(this.prisma, u);
    const rows = await this.prisma.evtInvitation.findMany({
      where: { eventId, ...(status ? { status } : {}), ...(scope ? { salesOwnerId: { in: scope } } : {}) },
      include: { guest: true }, orderBy: { invitedAt: 'desc' }, take: 2000,
    });
    const owners = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.salesOwnerId).filter(Boolean) as string[])] } }, select: { id: true, name: true } });
    const nm = new Map(owners.map((o) => [o.id, o.name]));
    const pii = ['super_admin', 'admin', 'manager'].includes(u.role) || scope !== null; // sales may see the guests THEY invited
    return rows.map((r) => ({ id: r.id, status: r.status, invitedAt: r.invitedAt, deliveredAt: r.deliveredAt, rsvpAt: r.rsvpAt, registeredAt: r.registeredAt, checkedInAt: r.checkedInAt,
      guest: r.guest.fullName, guestId: r.guestId, company: r.guest.company, phone: pii ? r.guest.phone : null, owner: r.salesOwnerId ? nm.get(r.salesOwnerId) ?? null : null, ownerId: r.salesOwnerId }));
  }

  /** Sales staff always own what they create; admins may assign another owner. */
  async resolveOwner(u: RequestUser, requested?: string | null) {
    const scope = await ownerScope(this.prisma, u);
    if (!scope) return requested ?? null;
    if (requested && !scope.includes(requested)) throw forbidden();
    return requested ?? u.id;
  }

  async bulk(u: RequestUser, eventId: string, rows: Invitee[], requestedOwner: string | null | undefined, send: boolean) {
    if (!rows.length || rows.length > 500) throw bad('VALIDATION', 'rows must contain 1–500 entries');
    const owner = await this.resolveOwner(u, requestedOwner);
    const cats = await this.prisma.evtCategory.findMany();
    let created = 0, duplicates = 0;
    const errors: { row: number; error: string }[] = [];
    for (const [idx, row] of rows.entries()) {
      try {
        const cat = row.categoryCode ? cats.find((c) => c.code === row.categoryCode!.toUpperCase()) : undefined;
        const r = await this.create(eventId, { ...row, categoryId: row.categoryId ?? cat?.id }, owner, send);
        r.duplicate ? duplicates++ : created++;
      } catch (e) { errors.push({ row: idx + 1, error: (e as Error).message }); }
    }
    return { created, duplicates, errors };
  }

  async rsvp(id: string, response: unknown) {
    if (typeof response !== 'string' || !(RSVP as readonly string[]).includes(response)) throw bad('VALIDATION', 'response must be yes, no or maybe');
    const inv = await this.prisma.evtInvitation.findUnique({ where: { id } });
    if (!inv) throw notFound('INVITATION');
    await this.prisma.evtRsvp.create({ data: { invitationId: id, response } });
    if (['invited', 'delivered'].includes(inv.status)) await this.prisma.evtInvitation.update({ where: { id }, data: { status: 'rsvp', rsvpAt: new Date() } });
  }
}
export const _s = str;
