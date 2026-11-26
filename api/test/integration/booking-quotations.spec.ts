import * as fs from 'fs';
import * as path from 'path';
import { bookingProjectId, bookingRoomUrl, inRange, quotationRow } from '../../src/integrations/booking/booking-quotations.rules';
import { BookingQuotationsService } from '../../src/integrations/booking/booking-quotations.service';

/**
 * The quotation report reads Booking's own integration API (owner, 2026-11-26). See
 * booking-quotations.rules.ts for why the row opens the ROOM in Booking.
 */
const BASE = 'https://booking.chaithanin.com';

describe('the room link Booking understands', () => {
  it('names map to Booking\'s short project ids', () => {
    expect(bookingProjectId('Project LOVEIT')).toBe('loveit');
    expect(bookingProjectId('Love It Wongamat Beach Pattaya')).toBe('loveit');
    expect(bookingProjectId('MARINA GOLDEN BAY VICTORIA')).toBe('marina');
    expect(bookingProjectId('OLYMPUS CITY GARDEN')).toBe('olympus');
    expect(bookingProjectId('CITY GARDEN TOWER')).toBe('cgt');
    expect(bookingProjectId('Other Project')).toBeNull();
  });

  it('opens the room when it can, the project when there is no room, and Booking itself otherwise', () => {
    expect(bookingRoomUrl(BASE, 'Project LOVEIT', 'A1203')).toBe(`${BASE}/?project=loveit&room=A1203`);
    expect(bookingRoomUrl(BASE + '/', 'Project LOVEIT', '')).toBe(`${BASE}/?project=loveit`);
    // an unknown project is left out rather than sent and silently ignored by Booking's page
    expect(bookingRoomUrl(BASE, 'Somewhere New', '101')).toBe(`${BASE}/`);
  });
});

describe('a row', () => {
  const q = {
    quotationNo: 'QT-001', project: 'Project LOVEIT', unit: 'A1203', date: 'Wednesday, November 25, 2026', expireDate: '',
    status: 'Issued', quota: 'FQ', agency: 'AG-001', agencyId: 'bk-ag', salesPerson: 'Taisa', createdBy: 'taisa',
    createdAt: '2026-11-25T08:00:00.000Z',
  };

  it('carries the matched agency, and keeps what Booking had when nothing matched', () => {
    const r = quotationRow(q, BASE, { id: 'ag1', name: 'Prime Property' });
    expect(r).toMatchObject({ agencyId: 'ag1', agencyName: 'Prime Property', agencyRef: 'AG-001', seller: 'Taisa', expireDate: null });
    expect(quotationRow(q, BASE, null)).toMatchObject({ agencyId: null, agencyName: null, agencyRef: 'AG-001' });
  });

  it('a customer name only when Booking sent one (read:quotations:pii)', () => {
    expect(quotationRow(q, BASE, null).customer).toBeNull();
    expect(quotationRow({ ...q, customer: 'Ms. Liliia' }, BASE, null).customer).toBe('Ms. Liliia');
  });

  it('the period is half-open on Bangkok instants', () => {
    const rows = [{ createdAt: '2026-11-18T16:59:59Z' }, { createdAt: '2026-11-18T17:00:00Z' }, { createdAt: '2026-11-25T17:00:00Z' }];
    expect(inRange(rows, new Date('2026-11-18T17:00:00Z'), new Date('2026-11-25T17:00:00Z'))).toHaveLength(1);
  });
});

describe('the service', () => {
  const cfg = (env: Record<string, string>) => ({ get: (k: string) => env[k] }) as never;
  const bookings = { matchAgencies: jest.fn().mockResolvedValue(new Map([['ag-001', { id: 'ag1', name: 'Prime Property' }]])) } as never;
  afterEach(() => { (global as any).fetch = undefined; });

  it('without a key it says "not connected" and asks Booking nothing', async () => {
    (global as any).fetch = jest.fn();
    const out = await new BookingQuotationsService(cfg({}), bookings).list(new Date(0), new Date());
    expect(out).toEqual({ connected: false, customerNames: false, rows: [] });
    expect((global as any).fetch).not.toHaveBeenCalled();
  });

  it('sends the key as a bearer token, keeps the period, and matches the agency', async () => {
    (global as any).fetch = jest.fn().mockResolvedValue({
      ok: true, status: 200,
      json: async () => ({ pages: 1, data: [
        { quotationNo: 'QT-2', createdAt: '2026-11-26T03:00:00Z', agency: 'AG-001', project: 'Project LOVEIT', unit: 'B1' },
        { quotationNo: 'QT-1', createdAt: '2026-11-10T03:00:00Z', agency: 'AG-001' },
      ] }),
    });
    const out = await new BookingQuotationsService(cfg({ BOOKING_API_KEY: 'bk_live_test' }), bookings)
      .list(new Date('2026-11-18T17:00:00Z'), new Date('2026-11-26T17:00:00Z'));
    const [url, init] = (global as any).fetch.mock.calls[0];
    expect(url).toContain('/api/integration/v1/quotations?since=2026-11-18T17%3A00%3A00.000Z');
    expect(init.headers.Authorization).toBe('Bearer bk_live_test');
    expect(out.rows.map((r) => r.quotationNo)).toEqual(['QT-2']);
    expect(out.rows[0]).toMatchObject({ agencyId: 'ag1', bookingUrl: 'https://booking.chaithanin.com/?project=loveit&room=B1' });
  });

  it('a refused key is reported as such — never as "no quotations"', async () => {
    (global as any).fetch = jest.fn().mockResolvedValue({ ok: false, status: 403, json: async () => ({}) });
    const out = await new BookingQuotationsService(cfg({ BOOKING_API_KEY: 'k' }), bookings).list(new Date(0), new Date());
    expect(out.error).toMatch(/read:quotations/);
  });
});

describe('wiring', () => {
  const read = (...p: string[]) => fs.readFileSync(path.join(__dirname, '..', '..', '..', ...p), 'utf8');

  it('the key is an OPTIONAL secret, so a deploy before it exists does not stop', () => {
    const d = read('deploy.ps1');
    const opt = d.slice(d.indexOf('$OPTIONAL_SECRETS'));
    // a local copy first, then the one secret in Booking's project (ctn-booking = 817810537198)
    expect(opt).toContain('"BOOKING_API_KEY" = @("agency-booking-api-key", "projects/817810537198/secrets/booking-integration-key")');
  });

  it('the list is for managers and closers (it carries customers\' names)', () => {
    const c = read('api', 'src', 'integrations', 'booking', 'booking-webhook.controller.ts');
    const at = c.indexOf("@Get('quotations')");
    expect(at).toBeGreaterThan(-1);
    expect(c.slice(c.lastIndexOf('@Roles(', at), at)).toContain("@Roles('admin', 'closer', 'manager')");
  });

  it('CRM 360 shows the panel for the period it is showing', () => {
    expect(read('web', 'src', 'pages', 'Crm360FlowPage.tsx'))
      .toContain('<BookingQuotationsPanel from={data.range.from} to={data.range.to} period={periodShort} />');
  });
});
