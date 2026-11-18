import { readFileSync } from 'fs';
import { join } from 'path';
import {
  PENDING_MAX_FILES, PENDING_MAX_MB, addPending, isPicture, pendingFileProblem, prettySize, uploadOutcome,
} from '../../../web/src/utils/pendingFiles';
import { ATTACH_MAX_MB, ATTACH_MAX_PER_RECORD } from '../../src/attachments/attachments.rules';

/**
 * Pictures on a request that is not saved yet (2026-11-18).
 *
 * Asked from the New Marketing Material Request form, which said "Save the request first ...
 * documents are attached on it": "สามารถแนบไฟล์รูปได้" - let me attach pictures here. The
 * Advertising form had the same wall, in other words ("create the request first, then reopen it").
 *
 * Files are stored against a record's id, and a new request has none. So the form holds what is
 * chosen and sends it the moment the save returns an id.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '../../../web/src', ...p), 'utf8');
const file = (name: string, size = 1000, type = 'image/jpeg') => ({ name, size, type });
const MB = 1024 * 1024;

describe('what may be chosen', () => {
  it('the limits are the server\'s, so nothing is accepted here that it would refuse', () => {
    expect(PENDING_MAX_MB).toBe(ATTACH_MAX_MB);
    expect(PENDING_MAX_FILES).toBe(ATTACH_MAX_PER_RECORD);
  });

  it('a picture of any ordinary size', () => {
    expect(pendingFileProblem(file('shelf.jpg', 3 * MB), [])).toBe('');
    expect(pendingFileProblem(file('limit.jpg', 20 * MB), [])).toBe('');
  });

  it('not an empty file, and not one over the limit', () => {
    expect(pendingFileProblem(file('blank.jpg', 0), [])).toBe('blank.jpg is empty');
    expect(pendingFileProblem(file('huge.mov', 20 * MB + 1, 'video/quicktime'), [])).toBe('huge.mov is over 20 MB');
  });

  it('not more than a request can carry', () => {
    const full = Array.from({ length: 20 }, (_, n) => file(`p${n}.jpg`));
    expect(pendingFileProblem(file('one-more.jpg'), full)).toBe('Up to 20 files per request');
    expect(pendingFileProblem(file('one-more.jpg'), full.slice(1))).toBe('');
  });

  it('not the same file twice - picking it again by mistake is the usual way it happens', () => {
    expect(pendingFileProblem(file('shelf.jpg', 500), [file('shelf.jpg', 500)])).toBe('shelf.jpg is already chosen');
    // a different photo that happens to share the camera's file name is not the same file
    expect(pendingFileProblem(file('IMG_0001.jpg', 501), [file('IMG_0001.jpg', 500)])).toBe('');
  });
});

describe('adding to what is chosen', () => {
  it('adds what can be added, says what cannot, and keeps everything already chosen', () => {
    const before = [file('a.jpg')];
    const { chosen, refused } = addPending(before, [file('b.jpg'), file('empty.jpg', 0), file('c.pdf', 10, 'application/pdf'), file('a.jpg')]);
    expect(chosen.map((f) => f.name)).toEqual(['a.jpg', 'b.jpg', 'c.pdf']);
    expect(refused).toEqual(['empty.jpg is empty', 'a.jpg is already chosen']);
    expect(before).toHaveLength(1); // not changed in place
  });

  it('stops at the limit within one pick, too', () => {
    const many = Array.from({ length: 25 }, (_, n) => file(`p${n}.jpg`));
    const { chosen, refused } = addPending([], many);
    expect(chosen).toHaveLength(20);
    expect(refused).toEqual(Array(5).fill('Up to 20 files per request'));
  });
});

describe('telling a picture from a file', () => {
  it('by its type, or by its name when the browser gives no type', () => {
    expect(isPicture({ name: 'x', type: 'image/png' })).toBe(true);
    expect(isPicture({ name: 'photo.HEIC', type: '' })).toBe(true);
    expect(isPicture({ name: 'quote.pdf', type: 'application/pdf' })).toBe(false);
    expect(isPicture({ name: 'notes.txt' })).toBe(false);
  });

  it('sizes read as a person would say them', () => {
    expect(prettySize(300)).toBe('1 KB');
    expect(prettySize(80 * 1024)).toBe('80 KB');
    expect(prettySize(3.4 * MB)).toBe('3.4 MB');
  });
});

describe('after the save', () => {
  it('says how many were attached', () => {
    expect(uploadOutcome(1, [])).toEqual({ severity: 'success', text: 'Saved with 1 file attached' });
    expect(uploadOutcome(3, [])).toEqual({ severity: 'success', text: 'Saved with 3 files attached' });
  });

  it('names a file that failed - the request is saved either way, so it can be attached again there', () => {
    expect(uploadOutcome(2, ['shelf.jpg (Network Error)'])).toEqual({
      severity: 'warning',
      text: 'Saved, but 1 file was not attached: shelf.jpg (Network Error). Attach it again on the request.',
    });
    expect(uploadOutcome(0, ['a.jpg (x)', 'b.jpg (y)']).text).toBe('Saved, but 2 files were not attached: a.jpg (x), b.jpg (y). Attach them again on the request.');
  });

  it('says nothing when nothing was chosen', () => {
    expect(uploadOutcome(0, [])).toBeNull();
  });
});

describe('the two forms', () => {
  const component = WEB('components', 'PendingAttachments.tsx');
  const material = WEB('pages', 'MaterialRequestsPanel.tsx');
  const advertising = WEB('pages', 'AdvertisingRequestsPage.tsx');

  it('a new material request takes pictures in the form, and no longer says "save first"', () => {
    expect(material).not.toContain('Save the request first. It opens straight away');
    expect(material).toContain('<PendingAttachments files={pending} onChange={setPending} label="Pictures and documents" />');
  });

  it('they are sent to the request the save created, before it opens', () => {
    const save = material.slice(material.indexOf('const made = await materialRequestsApi.create(body);'));
    expect(save.indexOf("await uploadPending('material_request', made.id, pending)")).toBeGreaterThan(0);
    expect(save.indexOf("await uploadPending('material_request', made.id, pending)")).toBeLessThan(save.indexOf('onSaved(made.id)'));
  });

  it('the advertising form does the same', () => {
    expect(advertising).toContain('<PendingAttachments files={pending} onChange={setPending} label="Artwork, quotes, pictures" />');
    expect(advertising).toContain("const made = await api.post<{ id: string }>('/advertising-requests', f);");
    expect(advertising).toContain("await uploadPending('advertising_request', made.data.id, pending)");
  });

  it('closing a form with pictures chosen asks first, in both', () => {
    for (const src of [material, advertising]) expect(src).toContain('useUnsavedGuard(JSON.stringify(f) !== start || pending.length > 0)');
  });

  it('a saved request still uses the shared control, unchanged', () => {
    expect(material).toContain('<Attachments entity="material_request" id={initial.id}');
    expect(advertising).toContain('<Attachments entity="advertising_request" id={initial.id}');
  });

  it('sends through the same route as the shared control, one file at a time, and never fails the save', () => {
    expect(component).toContain('await api.post(`/attachments/${entity}/${id}`, fd);');
    expect(component).toContain("fd.append('file', f);");
    expect(component).toMatch(/for \(const f of files\) \{\s*try \{/);
  });

  it('a phone can take the photo directly', () => {
    expect(component).toContain('accept="image/*" capture="environment"');
  });

  it('pictures are previewed, and the previews are released', () => {
    expect(component).toContain('URL.createObjectURL(f)');
    expect(component).toContain('URL.revokeObjectURL(u)');
  });
});
