import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RegistrationService } from './registration.service';
import { EVENT_STATUSES, date, int, str } from './events.dto';
import { EvtError, bad, conflict, notFound, slugify } from './events.util';

const ALLOWED: Record<string, string[]> = {
  draft: ['published', 'cancelled'], published: ['closed', 'completed', 'cancelled', 'draft'],
  closed: ['published', 'completed', 'cancelled'], completed: [], cancelled: [],
};

@Injectable()
export class EventsService {
  constructor(private prisma: PrismaService, private registration: RegistrationService) {}

  /** What the public (no login) may see. Draft events are invisible. VIP/EMPLOYEE categories are internal-only. */
  publicShape(e: any, seatsUsed: number) {
    return {
      id: e.id, code: e.code, slug: e.slug, nameTh: e.nameTh, nameEn: e.nameEn, descriptionTh: e.descriptionTh, descriptionEn: e.descriptionEn,
      bannerUrl: e.bannerUrl, venue: e.venue, mapUrl: e.mapUrl, startsAt: e.startsAt, endsAt: e.endsAt, status: e.status,
      registrationDeadline: e.registrationDeadline, seatsLeft: Math.max(0, e.capacity - seatsUsed), requireApproval: e.requireApproval,
      waitlistEnabled: e.waitlistEnabled, maxCompanions: e.maxCompanions, customFields: e.customFields,
    };
  }

  async listPublic() {
    const evs = await this.prisma.evtEvent.findMany({ where: { status: { in: ['published', 'closed'] }, endsAt: { gte: new Date() } }, orderBy: { startsAt: 'asc' } });
    return Promise.all(evs.map(async (e) => this.publicShape(e, await this.registration.seatsUsed(this.prisma, e.id))));
  }

  async getPublic(slug: string) {
    const e = await this.prisma.evtEvent.findUnique({ where: { slug } });
    if (!e || e.status === 'draft') throw notFound('EVENT');
    const cats = await this.prisma.evtCategory.findMany({ where: { OR: [{ eventId: e.id }, { eventId: null }] } });
    return { ...this.publicShape(e, await this.registration.seatsUsed(this.prisma, e.id)),
      categories: cats.filter((c) => !['VIP', 'EMPLOYEE'].includes(c.code)).map((c) => ({ id: c.id, code: c.code, nameTh: c.nameTh, nameEn: c.nameEn })) };
  }

  /** Internal list: everyone logged in may SEE events and totals (owner decision); guest PII is gated elsewhere. */
  async list() {
    const evs = await this.prisma.evtEvent.findMany({ orderBy: { startsAt: 'desc' }, take: 200 });
    return Promise.all(evs.map(async (e) => ({ ...e, seatsUsed: await this.registration.seatsUsed(this.prisma, e.id) })));
  }

  async get(id: string) {
    const e = await this.prisma.evtEvent.findUnique({ where: { id } });
    if (!e) throw notFound('EVENT');
    return { ...e, seatsUsed: await this.registration.seatsUsed(this.prisma, id) };
  }

  private parse(b: any, partial: boolean) {
    const req = (v: unknown, f: string) => (partial && v === undefined ? undefined : v);
    const d: Record<string, unknown> = {};
    const set = (k: string, v: unknown) => { if (v !== undefined) d[k] = v; };
    set('nameTh', str(req(b.nameTh, 'nameTh'), 'nameTh', { min: 1, max: 200, optional: partial }));
    set('nameEn', str(req(b.nameEn, 'nameEn'), 'nameEn', { min: 1, max: 200, optional: partial }));
    set('descriptionTh', str(b.descriptionTh, 'descriptionTh', { max: 5000, optional: true }));
    set('descriptionEn', str(b.descriptionEn, 'descriptionEn', { max: 5000, optional: true }));
    set('venue', str(b.venue, 'venue', { max: 300, optional: true }));
    set('mapUrl', str(b.mapUrl, 'mapUrl', { max: 500, optional: true }));
    const banner = str(b.bannerUrl, 'bannerUrl', { max: 500, optional: true });
    if (banner && !/^(https:\/\/|\/event-banners\/)/.test(banner)) throw bad('VALIDATION', 'bannerUrl must be https:// or /event-banners/...', { field: 'bannerUrl' });
    set('bannerUrl', banner);
    set('startsAt', date(req(b.startsAt, 'startsAt'), 'startsAt', partial));
    set('endsAt', date(req(b.endsAt, 'endsAt'), 'endsAt', partial));
    set('registrationStartsAt', date(b.registrationStartsAt, 'registrationStartsAt', true));
    set('registrationDeadline', date(b.registrationDeadline, 'registrationDeadline', true));
    if (b.capacity !== undefined) set('capacity', int(b.capacity, 'capacity', { min: 1, max: 100000 }));
    if (b.maxCompanions !== undefined) set('maxCompanions', int(b.maxCompanions, 'maxCompanions', { min: 0, max: 20 }));
    for (const k of ['requireApproval', 'waitlistEnabled']) if (b[k] !== undefined) set(k, !!b[k]);
    if (b.customFields !== undefined) set('customFields', Array.isArray(b.customFields) ? b.customFields : []);
    if (b.settings !== undefined && typeof b.settings === 'object') set('settings', b.settings);
    const s = d.startsAt as Date | undefined, e = d.endsAt as Date | undefined;
    if (s && e && e <= s) throw bad('VALIDATION', 'endsAt must be after startsAt');
    return d;
  }

  async create(userId: string, b: any) {
    const code = str(b.code, 'code', { min: 2, max: 30 })!;
    if (!/^[A-Za-z0-9_-]+$/.test(code)) throw bad('VALIDATION', 'code may contain letters, digits, - and _', { field: 'code' });
    const data = this.parse(b, false) as any;
    const slug = str(b.slug, 'slug', { max: 80, optional: true }) ?? (slugify(data.nameEn) || slugify(code));
    const dup = await this.prisma.evtEvent.findFirst({ where: { OR: [{ code }, { slug }] } });
    if (dup) throw conflict('DUPLICATE', 'Event code or slug already exists');
    return this.prisma.evtEvent.create({ data: { ...data, code, slug, createdBy: userId } });
  }

  async update(id: string, b: any) {
    const cur = await this.prisma.evtEvent.findUnique({ where: { id } });
    if (!cur) throw notFound('EVENT');
    const data = this.parse(b, true) as any;
    if ((data.startsAt ?? cur.startsAt) >= (data.endsAt ?? cur.endsAt)) throw bad('VALIDATION', 'endsAt must be after startsAt');
    if (data.capacity !== undefined && data.capacity < (await this.registration.seatsUsed(this.prisma, id))) throw conflict('CAPACITY_BELOW_USED', 'Capacity is below seats already held');
    return this.prisma.evtEvent.update({ where: { id }, data });
  }

  async setStatus(id: string, status: unknown) {
    if (typeof status !== 'string' || !(EVENT_STATUSES as readonly string[]).includes(status)) throw bad('VALIDATION', 'invalid status');
    const cur = await this.prisma.evtEvent.findUnique({ where: { id } });
    if (!cur) throw notFound('EVENT');
    if (!ALLOWED[cur.status]?.includes(status)) throw conflict('INVALID_TRANSITION', `${cur.status} -> ${status} is not allowed`);
    const e = await this.prisma.evtEvent.update({ where: { id }, data: { status } });
    if (status === 'completed') await this.finalizeNoShows(id);
    return e;
  }

  /** Event completed: invitees who registered but never checked in become no-shows. */
  async finalizeNoShows(eventId: string) {
    await this.prisma.$executeRaw`
      UPDATE evt_invitations i SET status = 'no_show'
      WHERE i.event_id = ${eventId} AND i.status = 'registered'
        AND NOT EXISTS (SELECT 1 FROM evt_registrations r JOIN evt_attendees ra ON ra.registration_id = r.id
                        JOIN evt_attendance a ON a.attendee_id = ra.id AND a.result = 'SUCCESS'
                        WHERE r.event_id = i.event_id AND r.guest_id = i.guest_id)`;
  }

  async addDevice(eventId: string, name: unknown, userId: string) {
    await this.get(eventId);
    return this.prisma.evtDevice.create({ data: { eventId, name: str(name, 'name', { min: 1, max: 80 })!, registeredBy: userId } });
  }
  listDevices(eventId: string) { return this.prisma.evtDevice.findMany({ where: { eventId }, orderBy: { createdAt: 'asc' } }); }
}
export { EvtError };
