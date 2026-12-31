import * as fs from 'fs';
import * as path from 'path';
import { Crm360Service } from '../../src/crm360/crm360.service';
import { DRILL_PHOTO_MAX, TAG, officeVisitPhotoKeys } from '../../src/crm360/drill.rules';

/**
 * The photos of the activities in the reports (owner, 2026-12-26, two screenshots of the drill-downs
 * of the Manager Report and CRM 360: "we need to see and show the photos of the activities in the
 * reporting now its not showing" and, on an opened report, "here it must to show the photo of the
 * activities").
 *
 * A visit's photos come in two kinds: the form's public `{ url }` and the Visits page's private
 * `{ path }` (fetched with the reader's token). Both must reach the row and the opened report.
 */

const web = (p: string) => fs.readFileSync(path.join(__dirname, '../../../web/src', p), 'utf8');
const part = (src: string, from: string) => {
  const i = src.indexOf(from);
  if (i < 0) throw new Error(`missing: ${from}`);
  const next = src.slice(i + from.length).search(/\n(?:export )?function /);
  return next < 0 ? src.slice(i) : src.slice(i, i + from.length + next);
};

describe('a visit\'s photos as keys', () => {
  it('a public url as it is, a private photo as path:<path>, a path winning over a url', () => {
    expect(officeVisitPhotoKeys([
      { url: 'https://x/a.jpg', name: 'a' },
      { path: ' visit-photos/1.jpg ', name: '1' },
      { path: 'visit-photos/2.jpg', url: 'https://old/2.jpg' },
      'https://x/b.jpg',
    ])).toEqual(['https://x/a.jpg', 'path:visit-photos/1.jpg', 'path:visit-photos/2.jpg', 'https://x/b.jpg']);
  });

  it('each photo once; blank entries, other shapes and no photos give nothing', () => {
    expect(officeVisitPhotoKeys([{ url: 'u' }, { url: 'u ' }, { url: '' }, {}, null, 5, { path: '  ' }])).toEqual(['u']);
    expect(officeVisitPhotoKeys(null)).toEqual([]);
    expect(officeVisitPhotoKeys({ url: 'u' })).toEqual([]);
    expect(officeVisitPhotoKeys([])).toEqual([]);
  });
});

describe('the drill-down rows carry the photos', () => {
  const ADMIN = { id: 'u1', role: 'admin', activeRole: 'admin' } as never;
  const at = (h: number) => new Date(Date.UTC(2026, 11, 26, h));
  const base = {
    agencyId: 'ag1', saleId: 'u9', saleIds: [], purpose: 'agency_appointment,buy_condo', customerKind: 'new', broughtCustomer: 'yes',
    status: 'completed', interestedProjects: ['Marina'], interestedQuota: null, onlineChannel: null, newAgencyName: null,
    appointmentId: null, meetingMode: 'marina_office', location: null, leadId: null, agencyStaffId: null,
    note: 'Saw the show room', result: null, nextAction: null, feedback: null,
  };
  const many = Array.from({ length: 7 }, (_, i) => (i % 2 ? { path: `visit-photos/${i}.jpg` } : { url: `https://x/${i}.jpg` }));
  const VISITS = [
    { ...base, id: 'v1', customerName: 'Mr. Joseph', visitAt: at(2), photos: many },
    { ...base, id: 'v2', customerName: 'Mr. Ebrahim', visitAt: at(3), photos: [] },
    { ...base, id: 'v3', customerName: 'Ms. Old', visitAt: at(4), photos: null },
  ];
  let out: any;
  let select: Record<string, unknown>;
  beforeAll(async () => {
    const findMany = jest.fn().mockResolvedValue(VISITS);
    const db = {
      officeVisit: { findMany },
      customerLead: { findMany: jest.fn().mockResolvedValue([]) },
      booking: { findMany: jest.fn().mockResolvedValue([]) },
      dealStage: { findMany: jest.fn().mockResolvedValue([{ key: 'completed', isWon: true, isLost: false }]) },
      agency: { findMany: jest.fn().mockResolvedValue([{ id: 'ag1', name: 'Leader Group Estate' }]) },
      employee: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
      team: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'u9', name: 'Taisa' }]) },
      agencyStaff: { findMany: jest.fn().mockResolvedValue([]) },
      appointment: { findMany: jest.fn().mockResolvedValue([]) },
    } as never;
    out = await new Crm360Service(db).daily(ADMIN, { dateFrom: '2026-12-26', dateTo: '2026-12-26' } as never);
    select = findMany.mock.calls[0][0].select;
  });
  const row = (id: string) => out.drill.visits.find((v: { id: string }) => v.id === id);

  it('the office visits are read with their photos', () => {
    expect(select.photos).toBe(true);
  });

  it('a row has its first photos, public and private, and the count of all of them', () => {
    const r = row('v1');
    expect(r.photos).toEqual(['https://x/0.jpg', 'path:visit-photos/1.jpg', 'https://x/2.jpg', 'path:visit-photos/3.jpg']);
    expect(r.photos).toHaveLength(DRILL_PHOTO_MAX);
    expect(r.photoCount).toBe(7);
    // the same row is behind every figure that counted it
    expect(out.drill.tags[TAG.all].map((i: number) => out.drill.visits[i].id)).toEqual(expect.arrayContaining(['v1', 'v2', 'v3']));
  });

  it('a visit without photos sends none, so the row is as before', () => {
    for (const id of ['v2', 'v3']) {
      expect(row(id).photos).toBeUndefined();
      expect(row(id).photoCount).toBeUndefined();
    }
  });
});

describe('the drill-down shows them (web)', () => {
  const page = web('pages/Crm360FlowPage.tsx');

  it('each row in the list shows its photos beside what was written, a click opening the photo, not the row', () => {
    const line = part(page, 'function VisitLine(');
    expect(line).toMatch(/<WrittenReport text=\{v\.written\}[\s\S]*<VisitPhotos visitId=\{v\.id\} photos=\{v\.photos\}/);
    expect(line).toContain('e.stopPropagation()');
    expect(line).toContain('open the report to see them all');
  });

  it('the opened report has a Photos row with every photo, or says there is none', () => {
    const modal = part(page, 'export function PicVisitModal(');
    expect(modal).toMatch(/<SummaryRow label="Photos" value=\{visitPhotoKeys\(v\.photos\)\.length/);
    expect(modal).toContain('limit={50}');
    expect(modal).toContain('No photo was added to this visit.');
    expect(modal).toContain('<VisitPhotoFetch.Provider value={fetchVisitPhoto}>');
  });

  it('a private photo is fetched with the token through the visit, a public one used as it is', () => {
    const hook = part(page, 'function useVisitPhotos(');
    expect(hook).toContain("if (!key.startsWith('path:')) return Promise.resolve(key);");
    expect(hook).toContain("visitsApi.photoUrl(visitId, { path: key.slice('path:'.length) })");
    expect(hook).toContain('URL.revokeObjectURL');
    // the web and the server read a visit's photos the same way
    expect(page).toMatch(/const key = path \? `path:\$\{path\}` : url;/);
  });

  it('the strip\'s own viewer fetches a private photo too, not only its tiles', () => {
    const strip = web('components/PhotoStrip.tsx');
    expect(strip).toMatch(/<ViewerImage key=\{all\[open\]\} src=\{all\[open\]\} resolve=\{resolve\}/);
    expect(part(strip, 'function ViewerImage(')).toContain('resolve(src)');
  });
});
