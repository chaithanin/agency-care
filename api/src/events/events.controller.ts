import { Body, Controller, Get, Param, Patch, Post, Query, UseFilters, UseGuards } from '@nestjs/common';
import { Roles } from '../auth/guards';
import { CurrentUser, RequestUser } from '../common/current-user.decorator';
import { EventsService } from './events.service';
import { RegistrationService } from './registration.service';
import { CheckinService } from './checkin.service';
import { TicketsService } from './tickets.service';
import { PrismaService } from '../prisma/prisma.service';
import { EvtErrorFilter } from './events.filter';
import { EventsEnabledGuard } from './events.enabled';
import { bad, maskPhone, notFound } from './events.util';
import { str, strArray } from './events.dto';

const MANAGERS = ['admin'] as const; // ROLE_IMPLIES: super_admin/admin (+ manager) pass @Roles('admin')
const canSeePii = (u: RequestUser) => ['super_admin', 'admin', 'manager'].includes(u.role);

/**
 * Internal (logged-in) API. Owner decision: EVERY logged-in role can see the Event menu, event list and totals.
 * Guest personal data (PII) and any change (create/approve/cancel/revoke) are limited to managers/admins;
 * check-in and walk-in to staff-level roles. Sales only see their own invited guests.
 */
@UseGuards(EventsEnabledGuard)
@UseFilters(EvtErrorFilter)
@Controller('events')
export class EventsController {
  constructor(private events: EventsService, private reg: RegistrationService, private checkin: CheckinService, private tickets: TicketsService, private prisma: PrismaService) {}

  // ---- visible to everyone logged in
  @Get() list() { return this.events.list(); }
  @Get(':id') get(@Param('id') id: string) { return this.events.get(id); }
  @Get(':id/dashboard') async dashboard(@Param('id') id: string) {
    const [ev, stats, byStatus] = await Promise.all([
      this.events.get(id), this.checkin.stats(id),
      this.prisma.evtRegistration.groupBy({ by: ['status'], where: { eventId: id }, _count: true }),
    ]);
    return { event: { id: ev.id, nameTh: ev.nameTh, nameEn: ev.nameEn, capacity: ev.capacity, seatsUsed: ev.seatsUsed }, ...stats, registrations: Object.fromEntries(byStatus.map((x) => [x.status, x._count])) };
  }

  // ---- management
  @Roles(...MANAGERS) @Post() create(@CurrentUser() u: RequestUser, @Body() b: any) { return this.events.create(u.id, b); }
  @Roles(...MANAGERS) @Patch(':id') update(@Param('id') id: string, @Body() b: any) { return this.events.update(id, b); }
  @Roles(...MANAGERS) @Post(':id/status') status(@Param('id') id: string, @Body() b: any) { return this.events.setStatus(id, b.status); }
  @Roles('staff') @Post(':id/devices') addDevice(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: any) { return this.events.addDevice(id, b.name, u.id); }
  @Get(':id/devices') devices(@Param('id') id: string) { return this.events.listDevices(id); }

  @Roles(...MANAGERS) @Get(':id/registrations')
  async registrations(@CurrentUser() u: RequestUser, @Param('id') id: string, @Query('status') status?: string) {
    const rows = await this.prisma.evtRegistration.findMany({ where: { eventId: id, ...(status ? { status } : {}) }, include: { guest: true, attendees: { where: { active: true }, include: { attendance: { where: { result: 'SUCCESS' }, select: { id: true }, take: 1 } } } }, orderBy: { createdAt: 'desc' }, take: 1000 });
    const pii = canSeePii(u);
    return rows.map((r) => ({ id: r.id, status: r.status, channel: r.channel, company: r.company, agency: r.agency, createdAt: r.createdAt, attendees: r.attendees.map((a) => a.name),
      checkedIn: r.attendees.some((a) => a.attendance.length > 0),
      guest: { id: r.guest.id, fullName: r.guest.fullName, phone: pii ? r.guest.phone : maskPhone(r.guest.phone), email: pii ? r.guest.email : null } }));
  }
  @Roles(...MANAGERS) @Post('registrations/:rid/approve') approve(@Param('rid') rid: string) { return this.reg.approve(rid); }
  @Roles(...MANAGERS) @Post('registrations/:rid/cancel') cancel(@Param('rid') rid: string) { return this.reg.cancel(rid).then(() => ({ ok: true })); }
  @Roles(...MANAGERS) @Post('tickets/:tid/revoke') async revoke(@Param('tid') tid: string) { if (!(await this.tickets.revoke(tid))) throw bad('NOT_ACTIVE', 'Ticket is not active'); return { ok: true }; }

  // ---- check-in (staff level and above)
  private async device(eventId: string, deviceId?: string | null) {
    if (!deviceId) return null;
    const d = await this.prisma.evtDevice.updateMany({ where: { id: deviceId, eventId, active: true }, data: { lastSeenAt: new Date() } });
    if (!d.count) throw bad('UNKNOWN_DEVICE', 'Register this device for the event first');
    return deviceId;
  }
  private async assertAssigned(u: RequestUser, eventId: string) {
    const ev = await this.prisma.evtEvent.findUnique({ where: { id: eventId }, select: { id: true } });
    if (!ev) throw notFound('EVENT');
    void u; // assignment-by-event (evt_staff) is enforced for check-in-only accounts in a later step; staff+ may check in any event
  }

  @Roles('staff') @Post(':id/checkin/scan')
  async scan(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: any) {
    await this.assertAssigned(u, id);
    return this.checkin.perform({ eventId: id, token: str(b.token, 'token', { min: 1, max: 200 })!, deviceId: await this.device(id, b.deviceId), staffId: u.id, method: 'qr' });
  }
  @Roles('staff') @Post(':id/checkin/manual')
  async manual(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: any) {
    await this.assertAssigned(u, id);
    return this.checkin.perform({ eventId: id, attendeeId: str(b.attendeeId, 'attendeeId', { min: 1, max: 64 })!, deviceId: await this.device(id, b.deviceId), staffId: u.id, method: 'manual' });
  }
  @Roles('staff') @Get(':id/checkin/stats') stats(@Param('id') id: string) { return this.checkin.stats(id); }
  @Roles('staff') @Post(':id/checkin/sync')
  async sync(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: any) {
    await this.assertAssigned(u, id);
    if (!Array.isArray(b.scans) || b.scans.length > 2000) throw bad('VALIDATION', 'scans must be a list of at most 2000');
    return this.checkin.sync(id, await this.device(id, b.deviceId), u.id, b.scans.map((s: any) => ({ token: str(s.token, 'token', { max: 200 })!, scannedAt: new Date(s.scannedAt).toISOString() })));
  }
  @Roles('staff') @Post(':id/walkins')
  async walkin(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() b: any) {
    await this.assertAssigned(u, id);
    if (b.pdpaAccepted !== true) throw bad('PDPA_REQUIRED', 'PDPA acknowledgement required');
    return this.checkin.walkin({ eventId: id, fullName: str(b.fullName, 'fullName', { min: 1, max: 120 })!, phone: str(b.phone, 'phone', { min: 8, max: 20 })!,
      email: str(b.email, 'email', { max: 200, optional: true }), categoryId: str(b.categoryId, 'categoryId', { max: 64, optional: true }), company: str(b.company, 'company', { max: 160, optional: true }),
      companions: strArray(b.companions, 'companions', 20), marketingConsent: b.marketingConsent === true, deviceId: await this.device(id, b.deviceId), staffId: u.id, checkInCompanions: b.checkInCompanions !== false });
  }
}
