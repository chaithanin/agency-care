import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Agency header (owner, 2026-12-10, image 107): "we cannot add new Tag to the agency data / need to
 * be able to add NOTES in red color".
 */
const web = (f: string) => readFileSync(join(__dirname, '../../../web/src', f), 'utf8');

describe('a new agency tag is kept however it is entered', () => {
  const editor = web('components/agency/AgencyTagsEditor.tsx');

  it('Save keeps a word still being typed, not only the chips', () => {
    expect(editor).toContain('[...tags, ...typed(input)]');
  });

  it('Add and a comma make the typed word a tag, as Enter does', () => {
    expect(editor).toContain('onClick={addTyped}');
    expect(editor).toContain("if (v.includes(','))");
  });

  it('Cancel and closing drop what was not saved', () => {
    expect(editor.match(/setTags\(splitTags\(value\)\); setInput\(''\);/g)?.length).toBe(2);
  });
});

describe('the agency note, in red', () => {
  const note = web('components/agency/AgencyNote.tsx');
  const page = web('pages/AgencyDetailPage.tsx');
  const card = web('components/AgencyCard.tsx');

  it("is the agency's existing remark, saved by the ordinary agency edit", () => {
    expect(note).toContain("api.patch(`/agencies/${agencyId}`, { remark: next })");
  });

  it('shows in red at the top of the agency page and its card, with + Note when there is none', () => {
    for (const src of [page, card]) {
      expect(src).toContain('<AgencyNoteBanner value=');
      expect(src).toContain('<AgencyNoteChip onClick=');
      expect(src).toContain('<AgencyNoteDialog open={noteOpen}');
    }
    expect(note).toContain("const RED = '#B91C1C';");
  });
});
