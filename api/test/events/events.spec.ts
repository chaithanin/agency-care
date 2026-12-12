import { spawn, ChildProcess } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { applyEventsMigrations } from '../../src/events/events.migrations';
import { TicketsService } from '../../src/events/tickets.service';
import { EventsNotifyService } from '../../src/events/notify.service';
import { RegistrationService, RegisterInput } from '../../src/events/registration.service';
import { CheckinService } from '../../src/events/checkin.service';
import { EventsService } from '../../src/events/events.service';
import { EventsEnabledGuard } from '../../src/events/events.enabled';
import { sha256 } from '../../src/events/events.util';

jest.setTimeout(120_000);
const PORT = 54000 + Math.floor(Math.random() * 900);
let srv: ChildProcess; let prisma: PrismaClient;
let reg: RegistrationService, checkin: CheckinService, events: EventsService, tickets: TicketsService;

beforeAll(async () => {
  srv = spawn(process.execPath, [path.join(__dirname, 'pg-server.mjs'), String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((res, rej) => { srv.stdout!.on('data', (d) => String(d).includes('READY') && res()); srv.on('exit', () => rej(new Error('pg server exited'))); });
  prisma = new PrismaClient({ datasources: { db: { url: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres?connection_limit=1&sslmode=disable` } }, log: [] });
  await applyEventsMigrations(prisma as any);
  tickets = new TicketsService(prisma as any);
  reg = new RegistrationService(prisma as any, tickets, new EventsNotifyService(prisma as any));
  checkin = new CheckinService(prisma as any, reg);
  events = new EventsService(prisma as any, reg);
});
afterAll(async () => { await prisma?.$disconnect(); srv?.kill('SIGTERM'); });

let n = 0;
const mkEvent = (over: Record<string, unknown> = {}) => {
  n++;
  return prisma.evtEvent.create({ data: { code: `E${n}-${PORT}`, slug: `e${n}-${PORT}`, nameTh: 'อีเวนต์', nameEn: `Event ${n}`, status: 'published', capacity: 10, maxCompanions: 3,
    startsAt: new Date(Date.now() + 86_400_000), endsAt: new Date(Date.now() + 90_000_000), ...over } });
};
let p = 0;
const input = (eventId: string, over: Partial<RegisterInput> = {}): RegisterInput => {
  p++;
  return { eventId, fullName: `Guest ${p}`, phone: `0890${String(100000 + p)}`, pdpaAccepted: true, channel: 'web', ...over };
};
const code = async (f: Promise<unknown>) => f.then(() => 'OK', (e) => e.code ?? e.message);

describe('events module: registration', () => {
  it('confirms, issues one individual ticket per attendee, stores only the token hash for lookup', async () => {
    const ev = await mkEvent();
    const r = await reg.register(input(ev.id, { companions: ['Plus One'] }));
    expect(r.status).toBe('confirmed');
    expect(r.attendees).toHaveLength(2);
    const tok = r.attendees[0].ticketToken!;
    expect(tok.startsWith('CEMS1.')).toBe(true);
    expect(tok).not.toMatch(/Guest|089/); // no personal data in the QR payload
    const row = await prisma.evtTicket.findFirstOrThrow({ where: { tokenHash: sha256(tok) } });
    expect(JSON.stringify(row)).not.toContain(tok); // raw token is not stored in clear
    expect(r.attendees[1].ticketToken).not.toBe(tok);
  });

  it('requires PDPA consent and a contact; marketing consent is independent', async () => {
    const ev = await mkEvent();
    expect(await code(reg.register(input(ev.id, { pdpaAccepted: false })))).toBe('PDPA_REQUIRED');
    expect(await code(reg.register({ ...input(ev.id), phone: null, email: null }))).toBe('CONTACT_REQUIRED');
    const r = await reg.register(input(ev.id, { marketingConsent: false }));
    const g = await prisma.evtGuest.findUniqueOrThrow({ where: { id: r.guestId } });
    expect(g.marketingConsent).toBe(false);
    const row = await prisma.evtRegistration.findUniqueOrThrow({ where: { id: r.registrationId } });
    expect(row.pdpaAcceptedAt).toBeTruthy();
  });

  it('never over-books: parallel registrations beyond capacity are refused with EVENT_FULL', async () => {
    const ev = await mkEvent({ capacity: 5 });
    const results = await Promise.all(Array.from({ length: 12 }, () => code(reg.register(input(ev.id)))));
    expect(results.filter((x) => x === 'OK')).toHaveLength(5);
    expect(results.filter((x) => x === 'EVENT_FULL')).toHaveLength(7);
    expect(await reg.seatsUsed(prisma as any, ev.id)).toBe(5);
  });

  it('rejects a duplicate registration of the same phone', async () => {
    const ev = await mkEvent();
    const i = input(ev.id);
    await reg.register(i);
    expect(await code(reg.register({ ...i, fullName: 'Same person' }))).toBe('ALREADY_REGISTERED');
  });

  it('blocks registration for draft/closed events', async () => {
    const ev = await mkEvent({ status: 'draft' });
    expect(await code(reg.register(input(ev.id)))).toBe('REGISTRATION_CLOSED');
  });

  it('waitlist: a cancellation promotes the oldest waitlisted registration and issues its ticket', async () => {
    const ev = await mkEvent({ capacity: 1, waitlistEnabled: true });
    const a = await reg.register(input(ev.id));
    const b = await reg.register(input(ev.id));
    expect([a.status, b.status]).toEqual(['confirmed', 'waitlisted']);
    await reg.cancel(a.registrationId);
    const after = await prisma.evtRegistration.findUniqueOrThrow({ where: { id: b.registrationId } });
    expect(after.status).toBe('confirmed');
    expect(await prisma.evtTicket.count({ where: { attendee: { registrationId: b.registrationId }, status: 'active' } })).toBe(1);
  });

  it('approval flow: pending has no ticket until approved', async () => {
    const ev = await mkEvent({ requireApproval: true });
    const r = await reg.register(input(ev.id));
    expect(r.status).toBe('pending');
    expect(r.attendees[0].ticketToken).toBeUndefined();
    await reg.approve(r.registrationId);
    expect(await prisma.evtTicket.count({ where: { attendee: { registrationId: r.registrationId } } })).toBe(1);
  });
});

describe('events module: check-in', () => {
  it('SUCCESS once, then ALREADY_CHECKED_IN', async () => {
    const ev = await mkEvent();
    const r = await reg.register(input(ev.id));
    const tok = r.attendees[0].ticketToken!;
    expect((await checkin.perform({ eventId: ev.id, token: tok, method: 'qr' })).result).toBe('SUCCESS');
    const again = await checkin.perform({ eventId: ev.id, token: tok, method: 'qr' });
    expect(again.result).toBe('ALREADY_CHECKED_IN');
    expect(again.color).toBe('red');
  });

  it('many simultaneous scans of one ticket produce exactly one admission', async () => {
    const ev = await mkEvent();
    const tok = (await reg.register(input(ev.id))).attendees[0].ticketToken!;
    const out = await Promise.all(Array.from({ length: 15 }, () => checkin.perform({ eventId: ev.id, token: tok, method: 'qr' })));
    expect(out.filter((x) => x.result === 'SUCCESS')).toHaveLength(1);
    expect(out.filter((x) => x.result === 'ALREADY_CHECKED_IN')).toHaveLength(14);
    expect(await prisma.evtAttendance.count({ where: { eventId: ev.id, result: 'SUCCESS' } })).toBe(1);
  });

  it('the database itself refuses a second SUCCESS row for the same attendee', async () => {
    const ev = await mkEvent();
    const r = await reg.register(input(ev.id));
    await checkin.perform({ eventId: ev.id, token: r.attendees[0].ticketToken!, method: 'qr' });
    await expect(prisma.evtAttendance.create({ data: { eventId: ev.id, attendeeId: r.attendees[0].id, result: 'SUCCESS' } })).rejects.toThrow();
  });

  it('rejects invalid, foreign-event, cancelled and revoked tickets', async () => {
    const a = await mkEvent(), b = await mkEvent();
    const r = await reg.register(input(a.id));
    expect((await checkin.perform({ eventId: a.id, token: 'CEMS1.nope', method: 'qr' })).result).toBe('INVALID_TICKET');
    expect((await checkin.perform({ eventId: a.id, token: 'garbage', method: 'qr' })).result).toBe('INVALID_TICKET');
    expect((await checkin.perform({ eventId: b.id, token: r.attendees[0].ticketToken!, method: 'qr' })).result).toBe('WRONG_EVENT');
    const r2 = await reg.register(input(a.id));
    await reg.cancel(r2.registrationId);
    expect((await checkin.perform({ eventId: a.id, token: r2.attendees[0].ticketToken!, method: 'qr' })).result).toBe('CANCELLED');
    const r3 = await reg.register(input(a.id));
    const t = await prisma.evtTicket.findFirstOrThrow({ where: { attendeeId: r3.attendees[0].id } });
    await tickets.revoke(t.id);
    expect((await checkin.perform({ eventId: a.id, token: r3.attendees[0].ticketToken!, method: 'qr' })).result).toBe('REVOKED');
  });

  it('pending registrations cannot enter (yellow)', async () => {
    const ev = await mkEvent({ requireApproval: true });
    const r = await reg.register(input(ev.id));
    const out = await checkin.perform({ eventId: ev.id, attendeeId: r.attendees[0].id, method: 'manual' });
    expect(out.result).toBe('PENDING_VERIFICATION');
    expect(out.color).toBe('yellow');
  });

  it('expired ticket is refused', async () => {
    const ev = await mkEvent();
    const r = await reg.register(input(ev.id));
    await prisma.evtTicket.updateMany({ where: { attendeeId: r.attendees[0].id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await checkin.perform({ eventId: ev.id, token: r.attendees[0].ticketToken!, method: 'qr' })).result).toBe('EXPIRED');
  });

  it('offline sync replays chronologically: earliest scan wins, later ones are reported as conflicts', async () => {
    const ev = await mkEvent();
    const tok = (await reg.register(input(ev.id))).attendees[0].ticketToken!;
    const t1 = new Date(Date.now() - 60_000).toISOString(), t2 = new Date(Date.now() - 30_000).toISOString();
    const out = await checkin.sync(ev.id, null, null, [{ token: tok, scannedAt: t2 }, { token: tok, scannedAt: t1 }]);
    expect(out.applied).toBe(1);
    expect(out.conflicts).toBe(1);
    const win = await prisma.evtAttendance.findFirstOrThrow({ where: { eventId: ev.id, result: 'SUCCESS' } });
    expect(win.scannedAt.toISOString()).toBe(t1);
    expect(win.offline).toBe(true);
  });

  it('walk-in registers (bypassing the window) and checks in', async () => {
    const ev = await mkEvent({ status: 'closed' });
    const out = await checkin.walkin({ eventId: ev.id, fullName: 'Walk In', phone: '0812345678', companions: ['Friend'] });
    expect(out.status).toBe('confirmed');
    expect(out.checkins.map((c) => c.result)).toEqual(['SUCCESS', 'SUCCESS']);
    expect((await checkin.stats(ev.id)).checkedIn).toBe(2);
  });

  it('invitation journey moves to checked_in and completed events mark no-shows', async () => {
    const ev = await mkEvent();
    const g1 = await prisma.evtGuest.create({ data: { fullName: 'Inv 1', phone: '0801110001', phoneNorm: '0801110001' } });
    const g2 = await prisma.evtGuest.create({ data: { fullName: 'Inv 2', phone: '0801110002', phoneNorm: '0801110002' } });
    for (const g of [g1, g2]) await prisma.evtInvitation.create({ data: { eventId: ev.id, guestId: g.id, status: 'invited' } });
    const r1 = await reg.register(input(ev.id, { phone: '0801110001' }));
    await reg.register(input(ev.id, { phone: '0801110002' }));
    await checkin.perform({ eventId: ev.id, token: r1.attendees[0].ticketToken!, method: 'qr' });
    await events.setStatus(ev.id, 'completed');
    const inv = await prisma.evtInvitation.findMany({ where: { eventId: ev.id } });
    expect(inv.find((i) => i.guestId === g1.id)!.status).toBe('checked_in');
    expect(inv.find((i) => i.guestId === g2.id)!.status).toBe('no_show');
  });
});

describe('events module: feature flag', () => {
  it('answers 404 unless EVENTS_ENABLED=1', () => {
    const g = new EventsEnabledGuard();
    delete process.env.EVENTS_ENABLED;
    expect(() => g.canActivate()).toThrow();
    process.env.EVENTS_ENABLED = '1';
    expect(g.canActivate()).toBe(true);
    delete process.env.EVENTS_ENABLED;
  });
  it('migrations are additive-only (no DROP/ALTER/UPDATE/DELETE of existing objects)', async () => {
    const { EVENTS_MIGRATION_STATEMENTS: S } = await import('../../src/events/events.migrations');
    // only creates, plus adding a column to OUR OWN evt_* tables; never touches existing Agency Care tables
    for (const s of S) expect(s).toMatch(/^(CREATE (TABLE|UNIQUE INDEX|INDEX) IF NOT EXISTS|ALTER TABLE "evt_[a-z_]+" ADD COLUMN IF NOT EXISTS)/);
  });
});
