import { readFileSync } from 'fs';
import { join } from 'path';
import { EVENTS_HOST, EVENTS_ORIGIN, isPublicEventsPath, onlyOpenEvent } from '../../../web/src/utils/eventsHost';
import { eventUrl, qrImageUrl, ticketsUrl } from '../../src/events/messages';

/**
 * The public event page at event.chaithanin.com (owner, 2026-12-16). The address reaches the same
 * service as the staff app, so only its front door differs, and the staff app's must not change.
 */
const ROOT = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf8');

describe('which pages open without signing in', () => {
  it('the event pages, on any address', () => {
    for (const host of [EVENTS_HOST, 'agency.chaithanin.com', 'agency-care-oohrdxzlwq-df.a.run.app', 'localhost']) {
      for (const p of ['/events', '/events/loveit-grand-opening', '/my-tickets']) expect([host, p, isPublicEventsPath(p, host)]).toEqual([host, p, true]);
    }
  });
  it('the front door only on the Events address: the staff app keeps its own', () => {
    expect(isPublicEventsPath('/', EVENTS_HOST)).toBe(true);
    for (const host of ['agency.chaithanin.com', 'agency-care-oohrdxzlwq-df.a.run.app', 'localhost', 'event.chaithanin.com.example.com', '']) {
      expect([host, isPublicEventsPath('/', host)]).toEqual([host, false]);
    }
  });
  it('no staff page, on the Events address either', () => {
    for (const p of ['/login', '/home', '/event-admin', '/event-checkin', '/eventsx']) expect([p, isPublicEventsPath(p, EVENTS_HOST)]).toEqual([p, false]);
  });
  it('App.tsx asks with the host, and the front door is the public page', () => {
    const app = read('web', 'src', 'App.tsx');
    expect(app).toContain('if (isPublicEventsPath(window.location.pathname, window.location.hostname)) {');
    expect(app).toContain('<Route path="/" element={<PublicEventsPage frontDoor />} />');
    expect(app).toContain('<Route path="/events" element={<PublicEventsPage />} />');
  });
});

describe('the front door goes straight to the one open event', () => {
  const e = (slug: string, status: string) => ({ slug, status });
  it('one open: that one, whatever else is closed', () => {
    expect(onlyOpenEvent([e('a', 'closed'), e('loveit-grand-opening', 'published')])?.slug).toBe('loveit-grand-opening');
  });
  it('none or several: the list', () => {
    expect(onlyOpenEvent([])).toBeNull();
    expect(onlyOpenEvent([e('a', 'closed')])).toBeNull();
    expect(onlyOpenEvent([e('a', 'published'), e('b', 'published')])).toBeNull();
  });
});

describe('the links sent to guests', () => {
  const before = process.env.EVENTS_PUBLIC_URL;
  afterEach(() => { if (before === undefined) delete process.env.EVENTS_PUBLIC_URL; else process.env.EVENTS_PUBLIC_URL = before; });
  it('carry the address the server is given', () => {
    process.env.EVENTS_PUBLIC_URL = `${EVENTS_ORIGIN}/`;
    expect(eventUrl('loveit-grand-opening')).toBe('https://event.chaithanin.com/events/loveit-grand-opening');
    expect(ticketsUrl('r1', 'k1')).toBe('https://event.chaithanin.com/my-tickets?r=r1&k=k1');
    expect(qrImageUrl('r1', 'a1', 'k1')).toMatch(/^https:\/\/event\.chaithanin\.com\/api\/public\/registrations\/r1\/qr\/a1/);
  });
  it('deploy.ps1 gives the new address only after it answered, and else the one that always works', () => {
    const ps = read('deploy.ps1');
    const set = ps.indexOf(`$EVENTS_URL = "${EVENTS_ORIGIN}"`);
    const ask = ps.indexOf('Invoke-WebRequest -Uri "$EVENTS_URL/api/health"');
    const back = ps.indexOf('$EVENTS_URL = "https://agency-care-oohrdxzlwq-df.a.run.app"');
    const use = ps.indexOf('$ENV_VARS += ",EVENTS_PUBLIC_URL=$EVENTS_URL"');
    expect(set).toBeGreaterThan(0);
    expect(ask).toBeGreaterThan(set);
    expect(back).toBeGreaterThan(ask);
    expect(use).toBeGreaterThan(back);
    expect(ps.match(/EVENTS_PUBLIC_URL=/g)).toHaveLength(1);
  });
});
