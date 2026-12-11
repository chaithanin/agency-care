import { Body, Controller, Get, Param, Post, Query, Res, UseFilters } from '@nestjs/common';
import type { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/guards';
import { EventsService } from './events.service';
import { RegistrationService } from './registration.service';
import { TicketsService } from './tickets.service';
import { PrismaService } from '../prisma/prisma.service';
import { EvtErrorFilter } from './events.filter';
import { bad, notFound, sha256, verifyLineLink } from './events.util';
import { str, companionList } from './events.dto';
import { EventsEnabledGuard } from './events.enabled';
import { UseGuards } from '@nestjs/common';
import { InvitationsService } from './invitations.service';
import { verifyLiffIdToken } from './line.verify';

/** Public (no login) endpoints for the website / LIFF: event pages, registration, "my tickets". Per-IP throttled. */
@Public()
@UseGuards(EventsEnabledGuard)
@UseFilters(EvtErrorFilter)
@Controller('public')
export class EventsPublicController {
  constructor(private events: EventsService, private reg: RegistrationService, private tickets: TicketsService, private prisma: PrismaService, private invitations: InvitationsService) {}

  @Get('events')
  list() { return this.events.listPublic(); }

  @Get('events/:slug')
  get(@Param('slug') slug: string) { return this.events.getPublic(slug); }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('events/:slug/register')
  async register(@Param('slug') slug: string, @Body() b: any) {
    const ev = await this.prisma.evtEvent.findUnique({ where: { slug }, select: { id: true, status: true } });
    if (!ev || ev.status === 'draft') throw notFound('EVENT');
    if (b.pdpaAccepted !== true) throw bad('PDPA_REQUIRED', 'PDPA acknowledgement required');
    let line = typeof b.lineIdToken === 'string' && b.lineIdToken ? await verifyLiffIdToken(b.lineIdToken) : undefined;
    if (!line && typeof b.lineLinkToken === 'string' && b.lineLinkToken) { // link issued by the LINE webhook to this very LINE user
      const uid = verifyLineLink(b.lineLinkToken);
      if (!uid) throw bad('LINE_LINK_INVALID', 'This LINE link has expired — send #event to the LINE account again');
      line = { userId: uid };
    }
    const r = await this.reg.register({
      eventId: ev.id, fullName: str(b.fullName, 'fullName', { min: 1, max: 120 })!, phone: str(b.phone, 'phone', { max: 20, optional: true }),
      email: str(b.email, 'email', { max: 200, optional: true }), categoryId: str(b.categoryId, 'categoryId', { max: 64, optional: true }),
      company: str(b.company, 'company', { max: 160, optional: true }), agency: str(b.agency, 'agency', { max: 160, optional: true }),
      companions: companionList(b.companions, 20), notes: str(b.notes, 'notes', { max: 1000, optional: true }),
      customAnswers: typeof b.customAnswers === 'object' && b.customAnswers ? b.customAnswers : {},
      pdpaAccepted: true, marketingConsent: b.marketingConsent === true, channel: line ? 'liff' : 'web', line,
    });
    return r;
  }

  /** A guest answers their own invitation link (the unguessable invitation id is the capability). */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('invitations/:id/rsvp')
  async rsvp(@Param('id') id: string, @Body() b: any) { await this.invitations.rsvp(id, b.response); return { ok: true }; }

  /** QR image for LINE messages (image/png). Same proof of ownership as "my tickets": registration id + access key. */
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get('registrations/:id/qr/:aid')
  async qr(@Param('id') id: string, @Param('aid') aid: string, @Query('k') k: string | undefined, @Res() res: Response) {
    const reg = await this.prisma.evtRegistration.findUnique({ where: { id }, select: { accessTokenHash: true } });
    if (!reg || !k || reg.accessTokenHash !== sha256(k)) throw notFound('REGISTRATION');
    const png = await this.tickets.qrPng(id, aid);
    if (!png) throw notFound('TICKET');
    res.setHeader('content-type', 'image/png').setHeader('cache-control', 'private, max-age=300').send(png);
  }

  /** "My tickets": the access key returned at registration proves ownership (only its SHA-256 is stored). */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('registrations/:id')
  async mine(@Param('id') id: string, @Query('k') k?: string) {
    const reg = await this.prisma.evtRegistration.findUnique({ where: { id }, include: { event: true } });
    if (!reg || !k || reg.accessTokenHash !== sha256(k)) throw notFound('REGISTRATION'); // same answer for wrong id and wrong key
    return { registrationId: reg.id, status: reg.status, event: { nameTh: reg.event.nameTh, nameEn: reg.event.nameEn, startsAt: reg.event.startsAt, venue: reg.event.venue }, tickets: await this.tickets.forRegistration(reg.id) };
  }
}
