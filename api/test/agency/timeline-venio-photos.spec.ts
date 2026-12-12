import { readFileSync } from 'fs';
import { join } from 'path';
import {
  VENIO_TIMELINE_BASIS, leadIsFromVenio, leadPhotoEvents, officeVisitPhotos, venioDealEvent,
} from '../../src/agency/timeline-extra.rules';
import { TIMELINE_TYPES, eventHref, eventLabel } from '../../../web/src/utils/timelineEvents';

/**
 * Venio deals and the photos of an agency's leads, on the agency's own history (owner,
 * 2026-11-17: "here show all data from venio, and show all photos and history from venio, all
 * visit photos of customer photo or leads, need to show here").
 *
 * ── What can and cannot be shown ────────────────────────────────────────────
 *
 * The only Venio data in this system is the deal table. There are no Venio photos and no Venio
 * conversation or activity history: Venio's API answers 200-empty and 204 for those, a scope
 * their side has not opened. So the request is met as far as the data goes — every Venio deal an
 * agency has — and the page SAYS what is missing rather than leaving an empty space to be read as
 * "this agency had none".
 */

const D = (iso: string) => new Date(iso);

describe('a Venio deal on the timeline', () => {
  const deal = {
    id: 'v1', dealNo: 'VTR1706', name: 'Mr. Navindar Singh', value: 4_500_000, seller: 'Anna',
    stage: 'Reservation', expectedCloseDate: D('2026-09-30T00:00:00.000Z'), probability: 60, notes: null,
    createdAt: D('2026-10-19T08:00:00.000Z'),
  };

  it('says which deal, whose, what stage and how much', () => {
    const e = venioDealEvent(deal);
    expect(e.type).toBe('venio_deal');
    expect(e.description).toBe('Venio deal VTR1706 · Mr. Navindar Singh · Reservation · THB 4,500,000');
    expect(e.actor).toBe('Anna');
    expect(e.metadata).toMatchObject({ dealNo: 'VTR1706', stage: 'Reservation', value: 4_500_000 });
  });

  it('sits on the expected close date when Venio sent one', () => {
    const e = venioDealEvent(deal);
    expect(e.date).toBe('2026-09-30T00:00:00.000Z');
    expect(e.metadata?.dateBasis).toBe('expected_close');
  });

  it('and on the sync date when it did not — and SAYS so', () => {
    // `createdAt` is the moment this system first synced the deal, not anything that happened at
    // the agency. Placing an entry there without saying so would show a deal "happening" on the
    // day somebody pressed Sync.
    const e = venioDealEvent({ ...deal, expectedCloseDate: null });
    expect(e.date).toBe('2026-10-19T08:00:00.000Z');
    expect(e.metadata?.dateBasis).toBe('synced');
  });

  it('a deal with no value does not print "THB 0"', () => {
    expect(venioDealEvent({ ...deal, value: 0 }).description).toBe('Venio deal VTR1706 · Mr. Navindar Singh · Reservation');
  });

  it('the page tells the reader which date it is', () => {
    const label = eventLabel(venioDealEvent(deal) as never);
    expect(label.title).toBe('Venio deal · Reservation');
    expect(label.detail).toContain('dated by expected close');
    const synced = eventLabel(venioDealEvent({ ...deal, expectedCloseDate: null }) as never);
    expect(synced.detail).toContain('dated by sync');
    expect(synced.detail).toContain('Venio sent no deal date');
  });
});

describe('the photos kept on an agency\'s leads', () => {
  const names = new Map([['l1', 'Miss Nina'], ['l2', 'Mr. Pai']]);
  const row = (id: string, lead: string, iso: string, data: Record<string, unknown> = {}) =>
    ({ id, customerLeadId: lead, createdAt: D(iso), data });

  it('thirty pictures from one day are ONE entry, not thirty', () => {
    const rows = Array.from({ length: 30 }, (_, i) => row(`p${i}`, 'l1', `2026-11-12T0${i % 9}:00:00.000Z`));
    const events = leadPhotoEvents(rows, names);
    expect(events).toHaveLength(1);
    expect(events[0].description).toBe('30 photos · Miss Nina');
    expect((events[0].metadata?.privatePhotos as unknown[])).toHaveLength(30);
  });

  it('a different lead, or a different day, is its own entry', () => {
    const events = leadPhotoEvents([
      row('a', 'l1', '2026-11-12T03:00:00.000Z'),
      row('b', 'l2', '2026-11-12T03:00:00.000Z'),
      row('c', 'l1', '2026-11-14T03:00:00.000Z'),
    ], names);
    expect(events.map((e) => e.description).sort()).toEqual(['1 photo · Miss Nina', '1 photo · Miss Nina', '1 photo · Mr. Pai']);
  });

  it('the day is the Bangkok day — a photo at 01:00 belongs to that morning', () => {
    // 18:30Z on the 11th is 01:30 on the 12th in Bangkok; 16:00Z on the 12th is 23:00 the same
    // Bangkok day. Grouped by UTC they would be split across two days.
    const events = leadPhotoEvents([
      row('a', 'l1', '2026-11-11T18:30:00.000Z'),
      row('b', 'l1', '2026-11-12T16:00:00.000Z'),
    ], names);
    expect(events).toHaveLength(1);
    expect(events[0].description).toBe('2 photos · Miss Nina');
  });

  it('is dated at the newest picture in the group', () => {
    const [e] = leadPhotoEvents([
      row('old', 'l1', '2026-11-12T02:00:00.000Z'), row('new', 'l1', '2026-11-12T09:00:00.000Z'),
    ], names);
    expect(e.date).toBe('2026-11-12T09:00:00.000Z');
    expect((e.metadata?.privatePhotos as { id: string }[])[0].id).toBe('new');
  });

  it('carries record ids and NEVER a url', () => {
    // The pictures are in the private bucket and are served only through a proxy that checks the
    // reader may see that lead. A url here would be a way round the rule of the record they
    // belong to.
    const [e] = leadPhotoEvents([row('p1', 'l1', '2026-11-12T03:00:00.000Z', { path: 'private/x.jpg', name: 'site.jpg', uploadedByName: 'Harry' })], names);
    expect(e.metadata?.privatePhotos).toEqual([{ id: 'p1', name: 'site.jpg' }]);
    expect(JSON.stringify(e)).not.toContain('private/x.jpg');
    expect(JSON.stringify(e)).not.toContain('"url"');
    expect(e.actor).toBe('Harry');
  });

  it('a lead whose name is not known still gets its photos', () => {
    const [e] = leadPhotoEvents([row('p1', 'gone', '2026-11-12T03:00:00.000Z')], names);
    expect(e.description).toBe('1 photo · a customer');
  });

  it('no photos is no entries', () => {
    expect(leadPhotoEvents([], names)).toEqual([]);
  });

  it('the page opens the customer record the pictures belong to', () => {
    const [e] = leadPhotoEvents([row('p1', 'l1', '2026-11-12T03:00:00.000Z')], names);
    expect(eventHref(e as never)).toBe('/customers/l1');
    expect(eventLabel(e as never)).toMatchObject({ title: '1 photo', detail: 'Miss Nina · from the customer record' });
  });
});

describe('leads that came from Venio', () => {
  /**
   * Found by measuring, not by reading: one agency's history showed 50 leads while its customer
   * list showed 8. The list leaves imported rows out (`dataScope: legacy`); the history never
   * did, and never said which of its leads had been carried over. My first account of what Venio
   * data exists named only the deal table and missed these entirely.
   */
  it('are recognised by the stamp the import leaves', () => {
    expect(leadIsFromVenio({ dataScope: 'legacy' })).toBe(true);
  });

  it('and by a Venio deal number, even after being re-scoped by hand', () => {
    expect(leadIsFromVenio({ dataScope: 'operational', venioDealNo: 'VTR1706' })).toBe(true);
  });

  it('an ordinary lead is not', () => {
    expect(leadIsFromVenio({ dataScope: 'operational', venioDealNo: null })).toBe(false);
    expect(leadIsFromVenio({ dataScope: null, venioDealNo: '  ' })).toBe(false);
    expect(leadIsFromVenio({})).toBe(false);
  });

  it('the page says so on the entry', () => {
    const base = { type: 'lead', date: '2026-10-19T00:00:00.000Z', metadata: { name: 'Mr. Dmitry', primaryType: 'lead' } };
    expect(eventLabel({ ...base, metadata: { ...base.metadata, fromVenio: true, venioDealNo: 'VTR1706' } } as never))
      .toMatchObject({ title: 'Lead \u00b7 lead \u00b7 from Venio', detail: 'Mr. Dmitry \u00b7 Venio VTR1706' });
    // Control: an ordinary lead reads exactly as it always did.
    expect(eventLabel(base as never)).toMatchObject({ title: 'Lead \u00b7 lead', detail: 'Mr. Dmitry' });
  });

  it('the history reads the two fields it needs to tell', () => {
    const svc = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'src', 'agency', 'agency.service.ts'), 'utf8');
    // the lead read also carries whose customer it is since 2026-12-12 (timeline-sight.rules)
    expect(svc).toContain('dealStages: true, dataScope: true, venioDealNo: true,');
    expect(svc).toContain('fromVenio: leadIsFromVenio(l)');
  });
});

describe('office-visit photos', () => {
  it('get an id each, so the page stops keying every thumbnail the same', () => {
    expect(officeVisitPhotos('ov1', [{ url: 'https://x/a.jpg', name: 'a.jpg' }, { url: 'https://x/b.jpg' }])).toEqual([
      { id: 'ov1:0', url: 'https://x/a.jpg', caption: 'a.jpg' },
      { id: 'ov1:1', url: 'https://x/b.jpg', caption: null },
    ]);
  });

  it('a bare string is accepted — older rows stored the url on its own', () => {
    expect(officeVisitPhotos('ov1', ['https://x/a.jpg'])).toEqual([{ id: 'ov1:0', url: 'https://x/a.jpg', caption: null }]);
  });

  it('an entry with no usable url is dropped, not drawn as a broken image', () => {
    expect(officeVisitPhotos('ov1', [{ name: 'lost.jpg' }, null, { url: '  ' }, { url: 'https://x/ok.jpg' }])).toEqual([
      { id: 'ov1:3', url: 'https://x/ok.jpg', caption: null },
    ]);
  });

  it('anything that is not a list is no photos', () => {
    expect(officeVisitPhotos('ov1', null)).toEqual([]);
    expect(officeVisitPhotos('ov1', '[]')).toEqual([]);
  });
});

describe('the page says what "from Venio" covers', () => {
  const SRC = (...p: string[]) => readFileSync(join(__dirname, '..', '..', 'src', ...p), 'utf8');
  const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
  const SVC = SRC('agency', 'agency.service.ts');
  const UI = WEB('components', 'AgencyTimeline.tsx');

  it('names what is shown and what is not in this system', () => {
    expect(VENIO_TIMELINE_BASIS).toContain('deal table synced from Venio');
    expect(VENIO_TIMELINE_BASIS).toContain('leads imported from Venio are marked as such');
    expect(VENIO_TIMELINE_BASIS).toContain('photos, conversations and activity history are not in this system');
  });

  it('the server sends it with every answer, and the page prints it', () => {
    expect(SVC).toContain('venioBasis: VENIO_TIMELINE_BASIS,');
    expect(UI).toContain('{venioBasis}');
  });

  it('both new kinds can be filtered for', () => {
    const keys = TIMELINE_TYPES.map((t) => t.key);
    expect(keys).toContain('venio_deal');
    expect(keys).toContain('photo');
    // Control: the kinds that were there are still there.
    expect(keys).toContain('visit');
    expect(keys).toContain('promotion');
  });

  it('Venio deals are found by the agency\'s code as well as its id', () => {
    // `agencyId` is resolved from the code at sync time and is empty for a deal synced before its
    // agency existed here. By id alone those deals would never appear.
    expect(SVC).toContain("where: { OR: [{ agencyId }, ...(agency?.code ? [{ agencyCode: agency.code }] : [])] },");
    expect(SVC).toContain('select: { name: true, code: true, createdAt: true }');
  });

  it('the photos are looked for on EVERY lead of the agency, not the fifty newest', () => {
    const i = SVC.indexOf('const agencyLeads = await this.prisma.customerLead.findMany({');
    expect(i).toBeGreaterThan(-1);
    expect(SVC.slice(i, i + 200)).toContain('take: 2000');
  });

  it('a source that cannot be read is logged, not swallowed', () => {
    // A history page must not fail over one of thirteen sources — but a source swallowed in
    // silence looks exactly like an agency with nothing in it.
    expect(SVC).toContain('venio deals unreadable');
    expect(SVC).toContain('lead photos unreadable');
  });

  it('private photos go through the auth-gated proxy, not an <img src>', () => {
    expect(UI).toContain('<AuthImg path={`/customer-leads/records/${ph.id}/photo`}');
    expect(UI).toContain('privatePhotos');
  });

  it('office-visit photos are normalised on the way out', () => {
    // only for a visit the viewer may see whole since 2026-12-12 (timeline-sight.rules)
    expect(SVC).toContain('photos: shown ? officeVisitPhotos(o.id, o.photos) : [],');
    expect(SVC).not.toContain('photoCount, photos: o.photos,');
  });
});
