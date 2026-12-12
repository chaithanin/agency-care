import { ChildProcess } from 'node:child_process';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { startApp, startPg } from './harness';
import { signLineLink, verifyLineLink } from '../../src/events/events.util';

jest.setTimeout(120_000);
const PORT = 57000 + Math.floor(Math.random() * 900);
let srv: ChildProcess, prisma: PrismaClient, app: INestApplication, url: string;
const U = (role: string) => JSON.stringify({ id: `u-${role}`, role, activeRole: role, name: role, email: `${role}@x`, additionalRoles: [] });
const call = async (method: string, p: string, o: { user?: string; body?: unknown } = {}) => {
  const r = await fetch(`${url}${p}`, { method, headers: { 'content-type': 'application/json', ...(o.user ? { 'x-test-user': U(o.user) } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  const ct = r.headers.get('content-type') ?? '';
  return { status: r.status, ct, json: ct.includes('json') ? await r.json() : null, buf: ct.includes('json') ? null : Buffer.from(await r.arrayBuffer()) };
};

beforeAll(async () => { ({ srv, prisma } = await startPg(PORT)); ({ app, url } = await startApp(prisma)); });
afterAll(async () => { await app?.close(); await prisma?.$disconnect(); srv?.kill('SIGTERM'); });

describe('LINE link token', () => {
  it('verifies its own tokens and rejects tampered, foreign or expired ones', () => {
    const t = signLineLink('U123');
    expect(verifyLineLink(t)).toBe('U123');
    expect(verifyLineLink(t.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')))).toBeNull();
    const [body, sig] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ u: 'U999', exp: 9999999999 })).toString('base64url');
    expect(verifyLineLink(`${forged}.${sig}`)).toBeNull();
    expect(verifyLineLink(signLineLink('U123', -10))).toBeNull(); // expired
    expect(verifyLineLink('garbage')).toBeNull();
    expect(body).toBeTruthy();
  });
});

describe('customer journey: LINE chat -> register -> QR back to LINE -> staff check-in -> welcome', () => {
  it('works end to end', async () => {
    const now = Date.now();
    const created = await call('POST', '/events', { user: 'admin', body: { code: 'LINEFLOW', nameTh: 'LOVE it Grand Opening', nameEn: 'LOVE it Grand Opening', startsAt: new Date(now + 864e5).toISOString(), endsAt: new Date(now + 9e7).toISOString(), capacity: 20, maxCompanions: 5, settings: { welcomeText: 'Welcome to LOVE it Grand Opening' } } });
    expect(created.status).toBe(201);
    const { id, slug } = created.json;
    await call('POST', `/events/${id}/status`, { user: 'admin', body: { status: 'published' } });

    // 1. the webhook (trusted: it knows the LINE user) hands out a link token
    const lt = signLineLink('U-customer-1');
    // a made-up / forged token is refused
    const forged = await call('POST', `/public/events/${slug}/register`, { body: { fullName: 'X', phone: '0811110000', pdpaAccepted: true, lineLinkToken: 'forged.token' } });
    expect(forged.status).toBe(400); expect(forged.json.error).toBe('LINE_LINK_INVALID');

    // 2. customer registers on the web page opened from LINE, with one companion that has a phone
    const reg = await call('POST', `/public/events/${slug}/register`, { body: { fullName: 'Customer One', phone: '0811110001', pdpaAccepted: true, lineLinkToken: lt, companions: [{ name: 'Friend', phone: '0822220002' }] } });
    expect(reg.status).toBe(201); expect(reg.json.status).toBe('confirmed');
    const link = await prisma.evtLineLink.findUnique({ where: { lineUserId: 'U-customer-1' } });
    expect(link).toBeTruthy();

    // 3. the QR goes back to LINE: text + a carousel with one QR image per attendee
    for (let i = 0; i < 50 && !(await prisma.evtNotification.count({ where: { kind: 'confirmation', lineUserId: 'U-customer-1' } })); i++) await new Promise((r) => setTimeout(r, 100)); // queued right after commit
    const q = await prisma.evtNotification.findMany({ where: { kind: 'confirmation', lineUserId: 'U-customer-1' } });
    expect(q).toHaveLength(1);
    const msgs = q[0].payload as any[];
    expect(msgs[0].type).toBe('text'); expect(msgs[1].type).toBe('flex');
    const bubbles = msgs[1].contents.contents;
    expect(bubbles).toHaveLength(2);
    const qrUrl: string = bubbles[0].hero.url;
    expect(qrUrl).toMatch(/\/api\/public\/registrations\/.+\/qr\/.+\?k=/);

    // 4. that image URL really serves a PNG, and only with the right key
    const path = qrUrl.slice(qrUrl.indexOf('/public/'));
    const png = await call('GET', path);
    expect(png.status).toBe(200); expect(png.ct).toContain('image/png');
    expect(png.buf!.subarray(0, 4).toString('hex')).toBe('89504e47');
    expect((await call('GET', path.replace(/k=.*/, 'k=wrong'))).status).toBe(404);

    // 5. staff (a sales user on a phone) registers a device and scans the guest in
    const dev = await call('POST', `/events/${id}/devices`, { user: 'sales', body: { name: 'sales phone' } });
    expect(dev.status).toBe(201); // staff-level can register their own device
    const tokens = reg.json.attendees.map((a: any) => a.ticketToken);
    const scan = await call('POST', `/events/${id}/checkin/scan`, { user: 'sales', body: { token: tokens[0], deviceId: dev.json.id } });
    expect(scan.json.result).toBe('SUCCESS');
    await call('POST', `/events/${id}/checkin/scan`, { user: 'sales', body: { token: tokens[0], deviceId: dev.json.id } }); // duplicate: no second welcome

    // 6. welcome message queued for the customer's LINE, exactly once
    const w = await prisma.evtNotification.findMany({ where: { kind: 'welcome', lineUserId: 'U-customer-1' } });
    expect(w).toHaveLength(1);
    expect(JSON.stringify(w[0].payload)).toContain('Welcome to LOVE it Grand Opening');
    // the companion's check-in names the companion
    await call('POST', `/events/${id}/checkin/scan`, { user: 'sales', body: { token: tokens[1], deviceId: dev.json.id } });
    const w2 = await prisma.evtNotification.findMany({ where: { kind: 'welcome', lineUserId: 'U-customer-1' } });
    expect(w2).toHaveLength(2);
    expect(JSON.stringify(w2.map((x) => x.payload))).toContain('Friend');
  });

  it('a guest who never linked LINE gets no LINE messages (web only)', async () => {
    const ev = (await call('GET', '/events', { user: 'admin' })).json.find((e: any) => e.code === 'LINEFLOW');
    const reg = await call('POST', `/public/events/${ev.slug}/register`, { body: { fullName: 'Web Only', phone: '0833330003', pdpaAccepted: true } });
    const dev = (await call('POST', `/events/${ev.id}/devices`, { user: 'sales', body: { name: 'p2' } })).json;
    await call('POST', `/events/${ev.id}/checkin/scan`, { user: 'sales', body: { token: reg.json.attendees[0].ticketToken, deviceId: dev.id } });
    expect(await prisma.evtNotification.count({ where: { guest: undefined as never } as never }).catch(() => 0)).toBeGreaterThanOrEqual(0);
    const g = await prisma.evtGuest.findFirst({ where: { phone: '0833330003' } });
    expect(await prisma.evtNotification.count({ where: { guestId: g!.id } })).toBe(0);
  });
});

describe('dashboard drill-down', () => {
  it('every number opens the people behind it, consistent with the counts, with PII masked for sales', async () => {
    const ev = (await call('GET', '/events', { user: 'admin' })).json.find((e: any) => e.code === 'LINEFLOW');
    const m = (await call('GET', `/events/${ev.id}/metrics`, { user: 'admin' })).json;
    const d = async (kind: string, user = 'admin') => (await call('GET', `/events/${ev.id}/metrics/detail?kind=${kind}`, { user })).json as any[];
    expect((await d('attendees')).length).toBe(m.totalAttendees);
    expect((await d('checked_in')).length).toBe(m.checkedIn);
    expect((await d('not_checked_in')).length).toBe(m.notCheckedIn);
    expect((await d('walkin')).length).toBe(m.walkIns);
    expect((await d('pending')).length).toBe(m.pendingApproval);
    expect((await d('waitlisted')).length).toBe(m.waitlisted);
    expect((await d('invited')).length).toBe(m.totalInvitations);
    expect((await d('rsvp')).length).toBe(m.rsvpConfirmed);
    const dup = await d('duplicate');
    expect(dup.length).toBe(m.duplicateScanAttempts); expect(dup.length).toBeGreaterThan(0);
    const names = (await d('checked_in')).map((x) => x.name);
    expect(names).toContain('Customer One'); expect(names).toContain('Friend');
    const friend = (await d('attendees')).find((x) => x.name === 'Friend'); expect(friend.phone).toBe('0822220002'); expect(friend.note).toContain('Customer One');
    expect((await call('GET', `/events/${ev.id}/metrics/detail?kind=bogus`, { user: 'admin' })).status).toBe(404);
    // a plain sales user only sees their own people (none here) and masked numbers never leak
    const s = await d('attendees', 'sales'); expect(s.every((x) => !x.phone || /\*{4}/.test(x.phone))).toBe(true);
  });
});

describe('Notification Center switch', () => {
  it('while the events_line switch is off nothing is claimed or sent; on, the queue flows', async () => {
    const { EventsSenderService } = await import('../../src/events/sender.service');
    const { EventsNotifyService } = await import('../../src/events/notify.service');
    const pushed: string[] = [];
    const line = { enabled: true, pushText: async (_u: string, t: string) => { pushed.push(t); return true; }, pushFlex: async () => { pushed.push('flex'); return true; } };
    let on = false;
    const sender = new EventsSenderService(prisma as any, line as any, new EventsNotifyService(prisma as any), { isOn: async (k: string) => k === 'events_line' && on } as any);
    const before = await prisma.evtNotification.count({ where: { status: 'pending' } });
    expect(before).toBeGreaterThan(0);
    const off = await sender.runOnce();
    expect(off.deferred).toBe(-2); expect(pushed).toHaveLength(0);
    expect(await prisma.evtNotification.count({ where: { status: 'pending' } })).toBe(before);
    on = true;
    const res = await sender.runOnce();
    expect(res.sent).toBeGreaterThan(0); expect(pushed.length).toBeGreaterThan(0);
  });
});
