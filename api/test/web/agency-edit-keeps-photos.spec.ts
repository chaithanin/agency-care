import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Editing an agency from a list no longer wipes its photos (2026-11-30).
 *
 * GET /agencies leaves `photos` out of every row (AGENCY_BULK_OMIT), the edit dialog seeded its form
 * from that row, and every save sent `photos: []` - which the update writes as given. So an agency
 * edited from Agencies or another list lost every photo, silently, since the omit landed (~7 Oct).
 * Found by the Agency List performance review.
 */
const repo = (...p: string[]) => join(__dirname, '..', '..', '..', ...p);
const dialog = readFileSync(repo('web', 'src', 'components', 'AddAgencyDialog.tsx'), 'utf8').replace(/\r\n/g, '\n');
const omit = readFileSync(repo('api', 'src', 'common', 'agency-bulk-omit.ts'), 'utf8');
const service = readFileSync(repo('api', 'src', 'agency', 'agency.service.ts'), 'utf8');

describe('the list really does leave photos out - the reason for all this', () => {
  it('AGENCY_BULK_OMIT drops photos from list rows', () => {
    expect(omit).toMatch(/AGENCY_BULK_OMIT = \{[\s\S]*?photos: true/);
  });
  it('the single read the dialog falls back to does not omit them', () => {
    const at = service.indexOf('  async get(id');
    expect(at).toBeGreaterThan(-1);
    expect(service.slice(at, at + 600)).not.toMatch(/omit:/);
  });
});

describe('the dialog', () => {
  it('sends photos only once it holds the real ones', () => {
    expect(dialog).toContain('...(photosLoaded ? { photos: form.photos } : {}),');
    expect(dialog).not.toMatch(/^\s+photos: form\.photos,$/m);
  });

  it('a row without photos means: read the full record before trusting the form', () => {
    expect(dialog).toContain('const rowHasPhotos = Array.isArray((editFor as { photos?: unknown }).photos);');
    expect(dialog).toContain('setPhotosLoaded(rowHasPhotos);');
    expect(dialog).toMatch(/api\.get<[^>]*>\(`\/agencies\/\$\{editFor\.id\}`\)/);
    expect(dialog).toContain('setPhotosLoaded(true);');
  });

  it('a photo added while the record loads is kept, not replaced', () => {
    expect(dialog).toContain('[...stored, ...p.photos.filter((x) => !stored.some((y) => y.url === x.url))]');
  });

  it('a failed read leaves photos out of the save instead of sending an empty list', () => {
    expect(dialog).toContain('.catch(() => undefined); // stays unloaded: the save keeps leaving photos out');
  });

  it('a new agency still sends its photos', () => {
    const empty = dialog.indexOf('setForm({ ...emptyForm });');
    expect(dialog.slice(empty, empty + 80)).toContain('setPhotosLoaded(true);');
  });
});
