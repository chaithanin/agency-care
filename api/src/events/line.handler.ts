import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { InvitationsService, RSVP } from './invitations.service';
import { eventUrl } from './messages';
import { signLineLink } from './events.util';

export interface LineEventLike {
  type: string; replyToken?: string; source?: { userId?: string };
  message?: { type: string; text?: string }; postback?: { data: string };
}

/**
 * Handles ONLY Events traffic inside Agency Care's existing LINE webhook: postbacks whose `action` starts with `cems_`
 * and the keyword `#event`. Everything else is left to the existing handlers untouched (they never see these).
 * Registered under the token 'EVENTS_LINE_HANDLER' and looked up lazily by the webhook controller (no module cycle).
 */
@Injectable()
export class EventsLineHandler {
  private log = new Logger('EventsLine');
  constructor(private prisma: PrismaService, private invitations: InvitationsService) {}

  handles(e: LineEventLike): boolean {
    if (e.type === 'postback' && e.postback?.data) return (new URLSearchParams(e.postback.data).get('action') ?? '').startsWith('cems_');
    if (e.type === 'message' && e.message?.type === 'text') return /^#event\b/i.test((e.message.text ?? '').trim());
    return false;
  }

  /** Returns the reply text (the webhook controller sends it with its existing reply helper). */
  async handle(e: LineEventLike): Promise<string> {
    const lineUserId = e.source?.userId;
    if (!lineUserId) return '';
    if (e.type === 'postback') {
      const d = new URLSearchParams(e.postback!.data);
      if (d.get('action') === 'cems_rsvp') return this.rsvp(lineUserId, d.get('inv') ?? '', d.get('r') ?? '');
      // the "Event registration" band on the OA's default rich menu - the same answer as #event
      if (d.get('action') === 'cems_events') return this.listEvents(lineUserId);
      return '';
    }
    return this.listEvents(lineUserId);
  }

  /** The invitation must belong to the guest linked to THIS LINE account — a forwarded button cannot answer for someone else. */
  private async rsvp(lineUserId: string, invId: string, response: string): Promise<string> {
    if (!(RSVP as readonly string[]).includes(response)) return '';
    const inv = await this.prisma.evtInvitation.findUnique({ where: { id: invId }, include: { event: true } });
    const link = inv ? await this.prisma.evtLineLink.findUnique({ where: { lineUserId } }) : null;
    if (!inv || !link || link.guestId !== inv.guestId) return 'Invitation not found.';
    await this.invitations.rsvp(inv.id, response);
    const url = eventUrl(inv.event.slug, inv.id, signLineLink(lineUserId));
    return response === 'yes' ? `Thanks! Please register to get your QR ticket: ${url}`
      : response === 'no' ? 'Noted, thank you for letting us know.' : `Noted. You can still register here: ${url}`;
  }

  private async listEvents(lineUserId: string): Promise<string> {
    const lt = signLineLink(lineUserId); // ties the registration made from these links to THIS LINE account
    const evs = await this.prisma.evtEvent.findMany({ where: { status: 'published', endsAt: { gte: new Date() } }, orderBy: { startsAt: 'asc' }, take: 5 });
    if (!evs.length) return 'No events are open for registration right now.';
    // Only the registration link of each event - no link to the app itself (user, 2026-12-12).
    return ['Open events:', ...evs.map((v) => `• ${v.nameEn} — ${eventUrl(v.slug, undefined, lt)}`)].join('\n');
  }
}
