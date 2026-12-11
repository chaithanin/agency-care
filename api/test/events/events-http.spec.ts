import { ChildProcess } from 'node:child_process';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import ExcelJS from 'exceljs';
import { startApp, startPg } from './harness';

jest.setTimeout(120_000);
const PORT = 56000 + Math.floor(Math.random() * 900);
let srv: ChildProcess, prisma: PrismaClient, app: INestApplication, url: string;
const U = (role: string, id = `u-${role}`) => JSON.stringify({ id, role, activeRole: role, name: role, email: `${role}@x`, additionalRoles: [] });
const call = async (method: string, p: string, o: { user?: string; body?: unknown } = {}) => {
  const r = await fetch(`${url}${p}`, { method, headers: { 'content-type': 'application/json', ...(o.user ? { 'x-test-user': U(o.user) } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  const ct = r.headers.get('content-type') ?? '';
  return { status: r.status, ct, json: ct.includes('json') ? await r.json() : null, buf: ct.includes('json') ? null : Buffer.from(await r.arrayBuffer()) };
};

beforeAll(async () => {
  ({ srv, prisma } = await startPg(PORT));
  await prisma.$executeRawUnsafe(`INSERT INTO users VALUES ('u-sales','Sales One'),('u-admin','Admin') ON CONFLICT DO NOTHING`);
  ({ app, url } = await startApp(prisma));
});
afterAll(async () => { await app?.close(); await prisma?.$disconnect(); srv?.kill('SIGTERM'); });

describe('HTTP layer: auth, roles, public flow', () => {
  let evId = '', slug = '';
  it('only admins create events; sales and anonymous are refused', async () => {
    const body = { code: 'HTTP1', nameTh: 'งานทดสอบ', nameEn: 'HTTP test', startsAt: new Date(Date.now() + 864e5).toISOString(), endsAt: new Date(Date.now() + 9e7).toISOString(), capacity: 10, maxCompanions: 1 };
    expect((await call('POST', '/events', { body })).status).toBe(403);
    expect((await call('POST', '/events', { user: 'sales', body })).status).toBe(403);
    const ok = await call('POST', '/events', { user: 'admin', body });
    expect(ok.status).toBe(201); evId = ok.json.id; slug = ok.json.slug;
    expect((await call('POST', `/events/${evId}/status`, { user: 'admin', body: { status: 'published' } })).status).toBe(201);
  });

  it('every logged-in role can see events and totals; anonymous cannot use internal routes', async () => {
    expect((await call('GET', '/events')).status).toBe(403);
    for (const r of ['sales', 'hr', 'read_only']) expect((await call('GET', '/events', { user: r })).status).toBe(200);
    expect((await call('GET', `/events/${evId}/dashboard`, { user: 'sales' })).status).toBe(200);
  });

  it('public registration works without login; PDPA is mandatory; ticket link needs the key', async () => {
    expect((await call('GET', '/public/events')).json.map((e: any) => e.slug)).toContain(slug);
    const noPdpa = await call('POST', `/public/events/${slug}/register`, { body: { fullName: 'A', phone: '0811110001' } });
    expect(noPdpa.status).toBe(400); expect(noPdpa.json.error).toBe('PDPA_REQUIRED');
    const reg = await call('POST', `/public/events/${slug}/register`, { body: { fullName: 'Guest One', phone: '0811110001', pdpaAccepted: true, companions: ['Plus One'] } });
    expect(reg.status).toBe(201); expect(reg.json.status).toBe('confirmed');
    const dup = await call('POST', `/public/events/${slug}/register`, { body: { fullName: 'Guest One', phone: '0811110001', pdpaAccepted: true } });
    expect(dup.status).toBe(409);
    const mine = await call('GET', `/public/registrations/${reg.json.registrationId}?k=${reg.json.accessKey}`);
    expect(mine.status).toBe(200); expect(mine.json.tickets).toHaveLength(2);
    expect(mine.json.tickets[0].qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect((await call('GET', `/public/registrations/${reg.json.registrationId}?k=wrong`)).status).toBe(404);
    expect((await call('GET', `/public/registrations/${reg.json.registrationId}`)).status).toBe(404);
  });

  it('capacity: 10th seat fills the event and the next guest gets a clear error', async () => {
    for (let i = 2; i <= 8; i++) await call('POST', `/public/events/${slug}/register`, { body: { fullName: `G${i}`, phone: `08111100${String(i).padStart(2, '0')}`, pdpaAccepted: true } });
    // Guest One + companion = 2 seats, 7 more singles = 9; one more fits, then the event is full
    const last = await call('POST', `/public/events/${slug}/register`, { body: { fullName: 'G9', phone: '0811110099', pdpaAccepted: true } });
    expect(last.json.status).toBe('confirmed');
    const over = await call('POST', `/public/events/${slug}/register`, { body: { fullName: 'G10', phone: '0811110098', pdpaAccepted: true } });
    expect(over.status).toBe(409); expect(over.json.error).toBe('EVENT_FULL'); // waitlist is off by default
  });

  it('registrations list: managers see PII, sales are refused; sales invitations are scoped and appear in their own metrics', async () => {
    expect((await call('GET', `/events/${evId}/registrations`, { user: 'sales' })).status).toBe(403);
    const adm = await call('GET', `/events/${evId}/registrations`, { user: 'admin' });
    expect(adm.json.find((r: any) => r.guest.fullName === 'Guest One').guest.phone).toBe('0811110001');
    const inv = await call('POST', `/events/${evId}/invitations`, { user: 'sales', body: { fullName: 'Prospect', phone: '0822220001' } });
    expect(inv.status).toBe(201);
    expect((await call('GET', `/events/${evId}/invitations`, { user: 'sales' })).json).toHaveLength(1);
    expect((await call('GET', `/events/${evId}/metrics`, { user: 'sales' })).json.totalInvitations).toBe(1);
  });

  it('check-in over HTTP: device required, QR once, duplicate shown, stats update', async () => {
    const reg = (await call('POST', `/public/events/${slug}/register`, { body: { fullName: 'Scan Me', phone: '0833330001', pdpaAccepted: true } })).json;
    expect(reg.error).toBe('EVENT_FULL'); // the first event is already full
    const free = await call('POST', '/events', { user: 'admin', body: { code: 'HTTP2', nameTh: 'อีกงาน', nameEn: 'Gate event', startsAt: new Date(Date.now() + 864e5).toISOString(), endsAt: new Date(Date.now() + 9e7).toISOString(), capacity: 20 } });
    const id2 = free.json.id, slug2 = free.json.slug;
    await call('POST', `/events/${id2}/status`, { user: 'admin', body: { status: 'published' } });
    const r = (await call('POST', `/public/events/${slug2}/register`, { body: { fullName: 'Gate Guest', phone: '0844440001', pdpaAccepted: true } })).json;
    const token = r.attendees[0].ticketToken as string;
    expect(token).toMatch(/^CEMS1\./);
    const noDev = await call('POST', `/events/${id2}/checkin/scan`, { user: 'sales', body: { token, deviceId: 'nope' } });
    expect(noDev.status).toBe(400); expect(noDev.json.error).toBe('UNKNOWN_DEVICE');
    const dev = (await call('POST', `/events/${id2}/devices`, { user: 'admin', body: { name: 'Gate 1' } })).json;
    const first = await call('POST', `/events/${id2}/checkin/scan`, { user: 'sales', body: { token, deviceId: dev.id } });
    expect(first.json.result).toBe('SUCCESS'); expect(first.json.color).toBe('green');
    const again = await call('POST', `/events/${id2}/checkin/scan`, { user: 'sales', body: { token, deviceId: dev.id } });
    expect(again.json.result).toBe('ALREADY_CHECKED_IN'); expect(again.json.color).toBe('red');
    const bogus = await call('POST', `/events/${id2}/checkin/scan`, { user: 'sales', body: { token: 'CEMS1.nonsense', deviceId: dev.id } });
    expect(bogus.json.result).toBe('INVALID_TICKET'); expect(bogus.json.color).toBe('red');
    const stats = (await call('GET', `/events/${id2}/checkin/stats`, { user: 'sales' })).json;
    expect(stats).toMatchObject({ expected: 1, checkedIn: 1, duplicateAttempts: 1 });
    expect((await call('POST', `/events/${id2}/checkin/scan`, { user: 'read_only', body: { token } })).status).toBe(403); // read-only accounts cannot write
  });

  it('banner: only https or bundled /event-banners paths are accepted and the public page gets it', async () => {
    const bad = await call('PATCH', `/events/${evId}`, { user: 'admin', body: { bannerUrl: 'javascript:alert(1)' } });
    expect(bad.status).toBe(400);
    const ok = await call('PATCH', `/events/${evId}`, { user: 'admin', body: { bannerUrl: '/event-banners/loveit-showroom.webp' } });
    expect(ok.status).toBe(200);
    expect((await call('GET', `/public/events/${slug}`)).json.bannerUrl).toBe('/event-banners/loveit-showroom.webp');
  });

  it('reports export is admin-only and the files are well-formed', async () => {
    expect((await call('GET', `/events/${evId}/reports/attendance?format=csv`, { user: 'sales' })).status).toBe(403);
    expect((await call('GET', `/events/${evId}/reports/attendance?format=pdf`, { user: 'admin' })).status).toBe(400);
    const csv = await call('GET', `/events/${evId}/reports/attendance?format=csv`, { user: 'admin' });
    expect(csv.status).toBe(200); expect(csv.ct).toContain('text/csv'); expect(csv.buf!.toString('utf8')).toContain('Guest One');
    const x = await call('GET', `/events/${evId}/reports/attendance?format=xlsx`, { user: 'admin' });
    expect(x.status).toBe(200);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.buf as any);
    expect(wb.worksheets[0].rowCount).toBeGreaterThan(5);
    const cmp = await call('GET', '/events/reports/compare?format=json', { user: 'admin' });
    expect(cmp.status).toBe(200); expect(Array.isArray(cmp.json)).toBe(true);
  });
});
