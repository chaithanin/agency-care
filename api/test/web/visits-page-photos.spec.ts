import * as fs from 'fs';
import * as path from 'path';
import {
  OFFICE_VISIT_MAX_PHOTOS, ROW_THUMBS, addPhotoState, fileProblem, isPublicPhoto, photoKey, roomFor, uniquePhotos, withPhotos,
} from '../../../web/src/utils/visitPhotos';
import { OFFICE_VISIT_MAX_PHOTOS as SERVER_MAX } from '../../src/office-visit/visit-photos.rules';

/**
 * The Visits page (manager, 2026-12-12): real thumbnails in PHOTOS, "Add photo" where the reader may
 * edit, a face beside "Visited by", "Planned by" on a plan; and the people told about new plans are
 * chosen under their switch on the Notification Center page.
 */

const web = (p: string) => fs.readFileSync(path.join(__dirname, '../../../web/src', p), 'utf8');

describe('the photos of a row', () => {
  it('each photo has one name, whatever kind it is', () => {
    expect(photoKey({ attachmentId: 'a1', url: 'x' })).toBe('attachment:a1');
    expect(photoKey({ path: ' visit-photos/1.jpg ' })).toBe('path:visit-photos/1.jpg');
    expect(photoKey({ url: 'https://x/a.jpg' })).toBe('https://x/a.jpg');
    expect(photoKey({})).toBe('');
    expect(photoKey(null)).toBe('');
  });

  it('each photo once and none blank — the list the thumbnails and the lightbox share', () => {
    const list = uniquePhotos([{ url: 'u1' }, { path: 'p1' }, { url: 'u1' }, {}, { attachmentId: 'a' }, { attachmentId: 'a' }]);
    expect(list.map(photoKey)).toEqual(['u1', 'path:p1', 'attachment:a']);
    expect(uniquePhotos(undefined)).toEqual([]);
  });

  it('only a public url is shown without the token', () => {
    expect(isPublicPhoto({ url: 'https://x/a.jpg' })).toBe(true);
    expect(isPublicPhoto({ path: 'visit-photos/1.jpg', url: 'old' })).toBe(false);
    expect(isPublicPhoto({ attachmentId: 'a1' })).toBe(false);
  });

  it('a row shows a few thumbnails, the rest as "+N"', () => {
    expect(ROW_THUMBS).toBeGreaterThanOrEqual(2);
    expect(ROW_THUMBS).toBeLessThanOrEqual(3);
  });
});

describe('Add photo', () => {
  it('shown only where the reader may edit; an office visit stops at the forms\' limit', () => {
    expect(addPhotoState({ source: 'visit_plan', canAddPhoto: false, photoCount: 0 }).show).toBe(false);
    expect(addPhotoState({ source: 'visit_plan', canAddPhoto: true, photoCount: 40 })).toEqual({ show: true, full: false, why: '' });
    expect(addPhotoState({ source: 'office_visit', canAddPhoto: true, photoCount: 9 }).full).toBe(false);
    expect(addPhotoState({ source: 'office_visit', canAddPhoto: true, photoCount: 10 })).toMatchObject({ show: true, full: true, why: expect.stringMatching(/10 photos/) });
    expect(OFFICE_VISIT_MAX_PHOTOS).toBe(SERVER_MAX);
  });

  it('takes only what still fits', () => {
    expect(roomFor({ source: 'office_visit', photoCount: 8 }, 5)).toBe(2);
    expect(roomFor({ source: 'office_visit', photoCount: 10 }, 1)).toBe(0);
    expect(roomFor({ source: 'visit_plan', photoCount: 30 }, 5)).toBe(5);
  });

  it('refuses a file that is not a photo, or too large for that upload, before sending it', () => {
    const MB = 1024 * 1024;
    expect(fileProblem({ type: 'image/jpeg', size: 2 * MB }, 'visit_plan')).toBeNull();
    expect(fileProblem({ type: 'application/pdf', size: 1, name: 'a.pdf' }, 'office_visit')).toBe('a.pdf is not a photo.');
    expect(fileProblem({ type: 'image/png', size: 9 * MB, name: 'big.png' }, 'visit_plan')).toBe('big.png is larger than 8 MB.');
    expect(fileProblem({ type: 'image/png', size: 9 * MB }, 'office_visit')).toBeNull();
  });

  it('the row is updated in place with each photo once', () => {
    const row = { id: 'v1', photos: [{ url: 'a' }], photoCount: 1 };
    expect(withPhotos(row, [{ url: 'a' }, { path: 'p' }, { path: 'p' }])).toEqual({ id: 'v1', photos: [{ url: 'a' }, { path: 'p' }], photoCount: 2 });
  });
});

describe('wired into the pages', () => {
  const page = web('pages/VisitsPage.tsx');
  const cell = web('components/VisitPhotoCell.tsx');
  const client = web('api/visits.ts');

  it('VISITED BY shows the face; a plan says who entered it', () => {
    expect(page).toMatch(/<StaffName name=\{r\.by\} userId=\{r\.byUserId\} employeeId=\{r\.byEmployeeId\}/);
    expect(page).toMatch(/Planned by/);
    expect(page).toMatch(/r\.plannedBy\.system\s*\n?\s*\?\s*'System'/);
  });

  it('PHOTOS shows thumbnails that open the lightbox at that photo, and the lightbox gets the full photo', () => {
    expect(page).toMatch(/<VisitPhotoCell row=\{r\}/);
    expect(page).toMatch(/startIndex=\{viewing\?\.index \?\? 0\}/);
    expect(cell).toMatch(/<PhotoStrip photos=\{keys\} limit=\{ROW_THUMBS\}/);
    expect(cell).toMatch(/<PhotoPill count=\{0\}/); // "no photos" stays
  });

  it('adds through the same endpoints the visit pages use', () => {
    expect(client).toMatch(/`\/visits\/plans\/\$\{planId\}\/work-photos`/);
    expect(client).toMatch(/`\/visit-records\/\$\{visitId\}\/photos\/attach`/);
    expect(client).toMatch(/`\/attachments\/file\/\$\{encodeURIComponent\(photo\.attachmentId\)\}`/);
    expect(cell).toMatch(/visitsApi\.uploadPhoto\(file\)[\s\S]*visitsApi\.attachPhoto\(row\.id, stored\)/);
  });

  it('the people told about new plans are chosen under their own switch', () => {
    const switches = web('components/NotificationSwitches.tsx');
    expect(switches).toMatch(/n\.key === 'plan_created' && <PlanCreatedRecipients canControl=\{canControl\} \/>/);
    const picker = web('components/PlanCreatedRecipients.tsx');
    expect(picker).toMatch(/'\/notifications\/plan-created\/recipients'/);
    expect(picker).toMatch(/'\/users\/options'/);
  });
});
