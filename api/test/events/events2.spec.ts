import { spawn, ChildProcess } from 'node:child_process';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { PrismaClient } from '@prisma/client';
import { applyEventsMigrations } from '../../src/events/events.migrations';
import { TicketsService } from '../../src/events/tickets.service';
import { EventsNotifyService } from '../../src/events/notify.service';
import { RegistrationService } from '../../src/events/registration.service';
import { CheckinService } from '../../src/events/checkin.service';
import { InvitationsService } from '../../src/events/invitations.service';
import { EventsSenderService } from '../../src/events/sender.service';
import { EventsReportsService, toCsv, toXlsx } from '../../src/events/reports.service';
import { EventsLineHandler } from '../../src/events/line.handler';
import { ownerScope } from '../../src/events/events.scope';

jest.setTimeout(120_000);
const PORT = 55000 + Math.floor(Math.random() * 900);
let srv: ChildProcess; let prisma: PrismaClient;
let reg: RegistrationService, checkin: CheckinService, inv: InvitationsService, sender: EventsSenderService, reports: EventsReportsService, handler: EventsLineHandler;
const fakeLine = { enabled: true, ok: true, sent: [] as any[], async pushText(to: string, t: string) { this.sent.push({ to, t }); return this.ok; }, async pushFlex(to: string, a: string) { this.sent.push({ to, a }); return this.ok; } };

const admin = { id: 'u-admin', role: 'admin', activeRole: 'admin', email: 'a@x', name: 'Admin', additionalRoles: [], isImpersonated: false } as any;
const sales1 = { ...admin, id: 'u-s1', role: 'sales', name: 'Sales One' };
const sales2 = { ...admin, id: 'u-s2', role: 'sales', name: 'Sales Two' };

beforeAll(async () => {
  srv = spawn(process.execPath, [path.join(__dirname, 'pg-server.mjs'), String(PORT)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((res, rej) => { srv.stdout!.on('data', (d) => String(d).includes('READY') && res()); srv.on('exit', () => rej(new Error('pg server exited'))); });
  prisma = new PrismaClient({ datasources: { db: { url: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres?connection_limit=1&sslmode=disable` } }, log: [] });
  await applyEventsMigrations(prisma as any);
  // minimal stand-ins for Agency Care's own tables that the module only READS
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT)`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS employees (id TEXT PRIMARY KEY, user_id TEXT, team_id TEXT)`);
  await prisma.$executeRawUnsafe(`INSERT INTO users VALUES ('u-s1','Sales One'),('u-s2','Sales Two'),('u-admin','Admin') ON CONFLICT DO NOTHING`);
  const notify = new EventsNotifyService(prisma as any);
  const tickets = new TicketsService(prisma as any);
  reg = new RegistrationService(prisma as any, tickets, notify);
  checkin = new CheckinService(prisma as any, reg);
  inv = new InvitationsService(prisma as any, notify);
  sender = new EventsSenderService(prisma as any, fakeLine as any, notify);
  reports = new EventsReportsService(prisma as any);
  handler = new EventsLineHandler(prisma as any, inv);
});
afterAll(async () => { await prisma?.$disconnect(); srv?.kill('SIGTERM'); });

let n = 0, p = 0;
const mkEvent = (over: Record<string, unknown> = {}) => { n++; return prisma.evtEvent.create({ data: { code: `S${n}-${PORT}`, slug: `s${n}-${PORT}`, nameTh: 'งาน', nameEn: `Show ${n}`, status: 'published', capacity: 50, venue: 'Hall A',
  startsAt: new Date(Date.now() + 86_400_000), endsAt: new Date(Date.now() + 90_000_000), ...over } }); };
const phone = () => `0891${String(200000 + ++p)}`;
const linkLine = (guestId: string, lineUserId: string) => prisma.evtLineLink.create({ data: { guestId, lineUserId } });
const code = async (f: Promise<unknown>) => f.then(() => 'OK', (e) => e.code ?? e.message);

describe('invitations & sales scope', () => {
  it('creates, de-duplicates and bulk-imports; sales always own what they create', async () => {
    const ev = await mkEvent();
    const a = await inv.create(ev.id, { fullName: 'Inv A', phone: '0801230001' }, 'u-s1', false);
    const dup = await inv.create(ev.id, { fullName: 'Inv A again', phone: '080-123-0001' }, 'u-s1', false);
    expect(dup.duplicate).toBe(true); expect(dup.id).toBe(a.id);
    const rowsIn = [{ fullName: 'B', phone: '0801230002' }, { fullName: 'C', phone: '0801230003' }, { fullName: 'B2', phone: '0801230002' }, { fullName: 'bad' } as any];
    expect(await code(inv.bulk(sales1, ev.id, rowsIn, 'u-s2', false))).toBe('FORBIDDEN'); // cannot assign someone else's ownership
    const r = await inv.bulk(sales1, ev.id, rowsIn, null, false);
    expect(r.created).toBe(2); expect(r.duplicates).toBe(1); expect(r.errors).toHaveLength(1);
    const rows = await prisma.evtInvitation.findMany({ where: { eventId: ev.id } });
    expect(rows.filter((x) => x.salesOwnerId === 'u-s1')).toHaveLength(3);
  });

  it('a sales user sees only their own invitations; admin sees all; foreign owner assignment is refused', async () => {
    const ev = await mkEvent();
    await inv.create(ev.id, { fullName: 'Mine', phone: phone() }, 'u-s1', false);
    await inv.create(ev.id, { fullName: 'Theirs', phone: phone() }, 'u-s2', false);
    expect((await inv.list(sales1, ev.id)).map((x) => x.guest)).toEqual(['Mine']);
    expect((await inv.list(admin, ev.id))).toHaveLength(2);
    expect(await code(inv.resolveOwner(sales1, 'u-s2'))).toBe('FORBIDDEN');
    expect(await inv.resolveOwner(sales1, null)).toBe('u-s1');
    expect(await inv.resolveOwner(admin, 'u-s2')).toBe('u-s2');
    expect(await ownerScope(prisma as any, admin)).toBeNull();
    expect(await ownerScope(prisma as any, sales1)).toEqual(['u-s1']);
  });

  it('RSVP moves the journey once and is validated', async () => {
    const ev = await mkEvent();
    const i = await inv.create(ev.id, { fullName: 'R', phone: phone() }, 'u-s1', false);
    await inv.rsvp(i.id, 'yes');
    expect((await prisma.evtInvitation.findUniqueOrThrow({ where: { id: i.id } })).status).toBe('rsvp');
    expect(await code(inv.rsvp(i.id, 'definitely'))).toBe('VALIDATION');
    expect(await code(inv.rsvp('missing', 'yes'))).toBe('INVITATION_NOT_FOUND');
  });

  it('registration through an invitation marks it registered, attributes the sales owner, and check-in completes it', async () => {
    const ev = await mkEvent();
    const ph = phone();
    const i = await inv.create(ev.id, { fullName: 'Journey', phone: ph }, 'u-s1', false);
    const r = await reg.register({ eventId: ev.id, fullName: 'Journey', phone: ph, pdpaAccepted: true, channel: 'web' });
    const row = await prisma.evtRegistration.findUniqueOrThrow({ where: { id: r.registrationId } });
    expect(row.salesOwnerId).toBe('u-s1');
    expect((await prisma.evtInvitation.findUniqueOrThrow({ where: { id: i.id } })).status).toBe('registered');
    await checkin.perform({ eventId: ev.id, token: r.attendees[0].ticketToken!, method: 'qr' });
    expect((await prisma.evtInvitation.findUniqueOrThrow({ where: { id: i.id } })).status).toBe('checked_in');
  });
});

describe('LINE delivery through the existing LineService', () => {
  beforeEach(() => { fakeLine.sent.length = 0; fakeLine.ok = true; (fakeLine as any).enabled = true; });

  it('only guests who linked LINE get messages; delivery marks the invitation delivered', async () => {
    const ev = await mkEvent();
    const withLine = await inv.create(ev.id, { fullName: 'WL', phone: phone() }, 'u-s1', true);
    const noLine = await inv.create(ev.id, { fullName: 'NL', phone: phone() }, 'u-s1', true);
    expect(noLine.duplicate).toBe(false);
    expect(await prisma.evtNotification.count({ where: { eventId: ev.id } })).toBe(0); // nothing queued before a LINE link exists
    const g = await prisma.evtGuest.findFirstOrThrow({ where: { invitations: { some: { id: withLine.id } } } });
    await linkLine(g.id, `U-${PORT}-1`);
    const again = await inv.create(ev.id, { guestId: g.id }, 'u-s1', true);
    expect(again.duplicate).toBe(true); // already invited: does not queue a second time
    // invite a new guest who already has a link
    const g2 = await prisma.evtGuest.create({ data: { fullName: 'Linked', phone: '0802220001', phoneNorm: '0802220001' } });
    await linkLine(g2.id, `U-${PORT}-2`);
    await inv.create(ev.id, { guestId: g2.id }, 'u-s1', true);
    const out = await sender.runOnce();
    expect(out.sent).toBe(1);
    expect(fakeLine.sent[0].to).toBe(`U-${PORT}-2`);
    const i2 = await prisma.evtInvitation.findFirstOrThrow({ where: { guestId: g2.id, eventId: ev.id } });
    expect(i2.status).toBe('delivered'); expect(i2.deliveredAt).toBeTruthy();
  });

  it('is idempotent: the same dedupe key never queues twice', async () => {
    const ev = await mkEvent();
    const g = await prisma.evtGuest.create({ data: { fullName: 'Idem' } });
    await linkLine(g.id, `U-${PORT}-3`);
    const notify = new EventsNotifyService(prisma as any);
    const a = await notify.enqueueForGuest(prisma as any, g.id, { eventId: ev.id, kind: 'reminder', messages: [{ type: 'text', text: 'x' }], dedupeKey: `k-${PORT}` });
    const b = await notify.enqueueForGuest(prisma as any, g.id, { eventId: ev.id, kind: 'reminder', messages: [{ type: 'text', text: 'x' }], dedupeKey: `k-${PORT}` });
    expect([a, b]).toEqual([true, false]);
  });

  it('failures back off exponentially and dead-letter after max attempts; a failed send never marks delivered', async () => {
    const ev = await mkEvent();
    const g = await prisma.evtGuest.create({ data: { fullName: 'Fail' } });
    await linkLine(g.id, `U-${PORT}-4`);
    await new EventsNotifyService(prisma as any).enqueueForGuest(prisma as any, g.id, { eventId: ev.id, kind: 'confirmation', messages: [{ type: 'text', text: 'hi' }], dedupeKey: `f-${PORT}` });
    fakeLine.ok = false;
    for (let attempt = 1; attempt <= 5; attempt++) {
      await prisma.$executeRaw`UPDATE evt_notifications SET run_after = now() WHERE dedupe_key = ${`f-${PORT}`} AND status = 'pending'`;
      expect((await sender.runOnce()).failed).toBeGreaterThanOrEqual(1); // other tests may have left due rows in the shared queue
      const row = await prisma.evtNotification.findFirstOrThrow({ where: { dedupeKey: `f-${PORT}` } });
      expect(row.attempts).toBe(attempt);
      expect(row.status).toBe(attempt < 5 ? 'pending' : 'dead');
      if (attempt < 5) expect(row.runAfter.getTime()).toBeGreaterThan(Date.now() + 60_000); // backed off
    }
    expect(await prisma.evtNotificationLog.count({ where: { eventId: ev.id, outcome: 'delivered' } })).toBe(0);
  });

  it('respects the daily push budget (the OA quota is shared with Agency Care)', async () => {
    process.env.EVENTS_LINE_DAILY_BUDGET = '0';
    try { expect((await sender.runOnce()).deferred).toBe(-1); } finally { delete process.env.EVENTS_LINE_DAILY_BUDGET; }
  });

  it('without a LINE token nothing is sent and the outcome is logged as mock', async () => {
    const ev = await mkEvent();
    const g = await prisma.evtGuest.create({ data: { fullName: 'Mock' } });
    await linkLine(g.id, `U-${PORT}-5`);
    await new EventsNotifyService(prisma as any).enqueueForGuest(prisma as any, g.id, { eventId: ev.id, kind: 'reminder', messages: [{ type: 'text', text: 'x' }], dedupeKey: `m-${PORT}` });
    (fakeLine as any).enabled = false;
    await sender.runOnce();
    expect(fakeLine.sent).toHaveLength(0);
    expect(await prisma.evtNotificationLog.count({ where: { eventId: ev.id, outcome: 'mock' } })).toBe(1);
  });

  it('registration confirmation is queued once for LINE-linked guests, including after approval', async () => {
    const ev = await mkEvent({ requireApproval: true });
    const ph = phone();
    const g = await prisma.evtGuest.create({ data: { fullName: 'Conf', phone: ph, phoneNorm: ph } });
    await linkLine(g.id, `U-${PORT}-6`);
    const r = await reg.register({ eventId: ev.id, fullName: 'Conf', phone: ph, pdpaAccepted: true, channel: 'web' });
    expect(r.status).toBe('pending');
    await reg.approve(r.registrationId);
    const q = await prisma.evtNotification.findMany({ where: { guestId: g.id, kind: 'confirmation' } });
    expect(q).toHaveLength(1);
    expect(JSON.stringify(q[0].payload)).toContain(`my-tickets?r=${r.registrationId}&k=`); // fresh access key in the link
  });

  it('reminders are scheduled once for confirmed LINE-linked guests of events starting within 24h', async () => {
    const ev = await mkEvent({ startsAt: new Date(Date.now() + 3 * 3600_000), endsAt: new Date(Date.now() + 6 * 3600_000) });
    const ph = phone();
    const g = await prisma.evtGuest.create({ data: { fullName: 'Rem', phone: ph, phoneNorm: ph } });
    await linkLine(g.id, `U-${PORT}-7`);
    await reg.register({ eventId: ev.id, fullName: 'Rem', phone: ph, pdpaAccepted: true, channel: 'web' });
    expect(await sender.scheduleReminders()).toBeGreaterThanOrEqual(1);
    expect(await sender.scheduleReminders()).toBe(0); // idempotent
    expect(await prisma.evtNotification.count({ where: { guestId: g.id, kind: 'reminder' } })).toBe(1);
  });
});

describe('LINE webhook handler (isolated from existing Agency Care commands)', () => {
  it('claims only cems_* postbacks and #event; leaves every existing command alone', () => {
    const pb = (data: string) => ({ type: 'postback', postback: { data }, source: { userId: 'U1' } });
    const tx = (text: string) => ({ type: 'message', message: { type: 'text', text }, source: { userId: 'U1' } });
    expect(handler.handles(pb('action=cems_rsvp&inv=1&r=yes'))).toBe(true);
    expect(handler.handles(tx('#event'))).toBe(true);
    for (const e of [pb('action=status'), pb('action=agency_prices'), tx('status'), tx('help'), tx('bind'), tx('AG-ABC123'), tx('event'), { type: 'follow', source: { userId: 'U1' } }, { type: 'unfollow', source: { userId: 'U1' } }]) {
      expect(handler.handles(e as any)).toBe(false);
    }
  });

  it('an RSVP button only works for the guest linked to that LINE account', async () => {
    const ev = await mkEvent();
    const i = await inv.create(ev.id, { fullName: 'Owner', phone: phone() }, 'u-s1', false);
    const g = await prisma.evtInvitation.findUniqueOrThrow({ where: { id: i.id } });
    await linkLine(g.guestId, `U-${PORT}-owner`);
    const stranger = await handler.handle({ type: 'postback', source: { userId: `U-${PORT}-stranger` }, postback: { data: `action=cems_rsvp&inv=${i.id}&r=yes` } });
    expect(stranger).toMatch(/not found/i);
    expect((await prisma.evtInvitation.findUniqueOrThrow({ where: { id: i.id } })).status).toBe('invited');
    const ok = await handler.handle({ type: 'postback', source: { userId: `U-${PORT}-owner` }, postback: { data: `action=cems_rsvp&inv=${i.id}&r=yes` } });
    expect(ok).toContain('/events/');
    expect((await prisma.evtInvitation.findUniqueOrThrow({ where: { id: i.id } })).status).toBe('rsvp');
  });

  it('#event lists open events', async () => {
    await mkEvent();
    expect(await handler.handle({ type: 'message', source: { userId: 'U9' }, message: { type: 'text', text: '#event' } })).toContain('/events/');
  });
});

describe('reports', () => {
  it('metrics: funnel, attendance, no-shows and scope', async () => {
    const ev = await mkEvent({ status: 'published' });
    const a = phone(), b = phone();
    await inv.create(ev.id, { fullName: 'MA', phone: a }, 'u-s1', false);
    await inv.create(ev.id, { fullName: 'MB', phone: b }, 'u-s2', false);
    const ra = await reg.register({ eventId: ev.id, fullName: 'MA', phone: a, pdpaAccepted: true, channel: 'web', companions: ['MA+1'] });
    await reg.register({ eventId: ev.id, fullName: 'MB', phone: b, pdpaAccepted: true, channel: 'web' });
    await checkin.perform({ eventId: ev.id, token: ra.attendees[0].ticketToken!, method: 'qr' });
    await checkin.perform({ eventId: ev.id, token: ra.attendees[0].ticketToken!, method: 'qr' }); // duplicate attempt
    const all: any = await reports.metrics(ev.id, null);
    expect(all.totalInvitations).toBe(2); expect(all.totalAttendees).toBe(3); expect(all.checkedIn).toBe(1);
    expect(all.duplicateScanAttempts).toBe(1); expect(all.notCheckedIn).toBe(2); expect(all.attendanceRate).toBeCloseTo(33.3, 1);
    const mine: any = await reports.metrics(ev.id, ['u-s2']);
    expect(mine.totalAttendees).toBe(1); expect(mine.scoped).toBe(true);
    const perf = all.salesPerformance.map((x: any) => [x.owner, x.registered, x.checked_in]);
    expect(perf).toEqual(expect.arrayContaining([['Sales One', 1, 1], ['Sales Two', 1, 0]]));
  });

  it('a checked-in registration can be cancelled: its tickets stop working and it leaves every figure (user, 2026-12-12)', async () => {
    const ev = await mkEvent({ maxCompanions: 1 });
    const ra = await reg.register({ eventId: ev.id, fullName: 'Test guest', phone: phone(), pdpaAccepted: true, channel: 'web', companions: ['Test guest +1'] });
    const rb = await reg.register({ eventId: ev.id, fullName: 'Real guest', phone: phone(), pdpaAccepted: true, channel: 'web' });
    await linkLine(ra.guestId, `U-cancel-a-${PORT}`); await linkLine(rb.guestId, `U-cancel-b-${PORT}`);
    const t = ra.attendees[0].ticketToken!;
    expect((await checkin.perform({ eventId: ev.id, token: t, method: 'qr' })).result).toBe('SUCCESS');
    expect((await checkin.perform({ eventId: ev.id, token: t, method: 'qr' })).result).toBe('ALREADY_CHECKED_IN');
    await checkin.perform({ eventId: ev.id, token: rb.attendees[0].ticketToken!, method: 'qr' });
    const before: any = await reports.metrics(ev.id, null);
    expect([before.totalAttendees, before.checkedIn, before.duplicateScanAttempts]).toEqual([3, 2, 1]);

    await expect(reg.cancel(ra.registrationId)).resolves.toBe(ev.id); // used to throw ALREADY_ATTENDED
    expect((await prisma.evtRegistration.findUnique({ where: { id: ra.registrationId } }))!.status).toBe('cancelled');
    expect(await prisma.evtTicket.count({ where: { attendeeId: { in: ra.attendees.map((a) => a.id) }, status: 'active' } })).toBe(0);
    expect((await checkin.perform({ eventId: ev.id, token: t, method: 'qr' })).result).toBe('CANCELLED');
    expect(await prisma.evtAttendance.count({ where: { attendeeId: ra.attendees[0].id, result: 'SUCCESS' } })).toBe(1); // the gate's record stays

    const m: any = await reports.metrics(ev.id, null);
    expect([m.totalAttendees, m.checkedIn, m.notCheckedIn, m.duplicateScanAttempts, m.attendanceRate]).toEqual([1, 1, 0, 0, 100]);
    expect(m.attendanceByTime.reduce((sum: number, x: any) => sum + Number(x.n), 0)).toBe(1);
    expect(m.salesPerformance.map((x: any) => [x.registered, x.checked_in])).toEqual([[1, 1]]);
    expect(await checkin.stats(ev.id)).toEqual({ expected: 1, checkedIn: 1, duplicateAttempts: 0 });
    expect((await reports.drill(admin, ev.id, 'checked_in')).map((r: any) => r.name)).toEqual(['Real guest']);
    expect(await reports.drill(admin, ev.id, 'duplicate')).toEqual([]);

    // the thank-you after the event goes only to the guest whose registration still stands
    await prisma.evtEvent.update({ where: { id: ev.id }, data: { status: 'completed', endsAt: new Date(Date.now() - 3_600_000) } });
    await sender.scheduleThankYous();
    const thanks = await prisma.$queryRaw<{ guest_id: string }[]>`SELECT guest_id FROM evt_notifications WHERE event_id = ${ev.id} AND kind = 'thankyou'`;
    expect(thanks.map((x) => x.guest_id)).toEqual([rb.guestId]);
  });

  it('attendance report: PII is masked for non-managers and sales only get their own rows', async () => {
    const ev = await mkEvent();
    const ph = '0899998888';
    await inv.create(ev.id, { fullName: 'Pii', phone: ph, email: 'pii@x.com' }, 'u-s1', false);
    await reg.register({ eventId: ev.id, fullName: 'Pii', phone: ph, email: 'pii@x.com', pdpaAccepted: true, channel: 'web' });
    await reg.register({ eventId: ev.id, fullName: 'Other', phone: phone(), pdpaAccepted: true, channel: 'web' });
    const asAdmin = await reports.attendance(admin, { eventId: ev.id });
    expect(asAdmin).toHaveLength(2);
    expect(asAdmin.find((r) => r.registrant === 'Pii')!.phone).toBe(ph);
    const asSales = await reports.attendance(sales1, { eventId: ev.id });
    expect(asSales).toHaveLength(1);
    expect(asSales[0].phone).not.toBe(ph); expect(String(asSales[0].phone)).toContain('****');
    expect(String(asSales[0].email)).toContain('***');
  });

  it('companions carry their own phone: stored per attendee and shown in the attendance report (not the registrant\'s phone)', async () => {
    const ev = await mkEvent({ maxCompanions: 3 });
    const ph = phone();
    const r = await reg.register({ eventId: ev.id, fullName: 'Lead', phone: ph, pdpaAccepted: true, channel: 'web', companions: [{ name: 'Friend A', phone: '0866660001' }, { name: 'Friend B', phone: '0866660002' }, 'Legacy String'] as any });
    expect(r.attendees.map((a) => a.name)).toEqual(['Lead', 'Friend A', 'Friend B', 'Legacy String'].slice(0, r.attendees.length));
    const rows = await prisma.evtAttendee.findMany({ where: { registrationId: r.registrationId }, orderBy: { seq: 'asc' } });
    expect(rows.map((x) => x.phone)).toEqual([null, '0866660001', '0866660002', null].slice(0, rows.length));
    const rep = await reports.attendance(admin, { eventId: ev.id });
    expect(rep.find((x) => x.attendee === 'Friend A')!.phone).toBe('0866660001');
    expect(rep.find((x) => x.attendee === 'Lead')!.phone).toBe(ph);
  });

  it('CSV neutralises formula injection and XLSX stores everything as plain text', async () => {
    const cols = [{ key: 'n', header: 'name' }, { key: 'v', header: 'value' }];
    const rows = [{ n: '=HYPERLINK("http://evil","x")', v: 5 }, { n: '+cmd', v: '@x' }, { n: 'a,"b"', v: new Date('2026-01-01T00:00:00Z') }];
    const csv = toCsv(cols, rows);
    expect(csv).toContain(`'=HYPERLINK`); expect(csv).toContain(`'+cmd`); expect(csv).toContain('"a,""b"""');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await toXlsx(cols, rows) as any);
    const ws = wb.worksheets[0];
    expect(ws.rowCount).toBe(4);
    for (const r of [2, 3]) for (const c of [1, 2]) {
      const v = ws.getCell(r, c).value as any;
      expect(typeof v === 'object' && v !== null && 'formula' in v).toBe(false); // never a formula
    }
    expect(ws.getCell(2, 1).value).toBe('=HYPERLINK("http://evil","x")'); // literal text, inert
  });
});
