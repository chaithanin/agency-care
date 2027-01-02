import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The Content Planner's page, read as source (owner, 2026-12-31): a part-filled item saves, shows on
 * the Board and the Calendar, opens again filled in, and its Save button reads "Save" on a phone.
 *
 * Why the button was grey and read "Make itemSave" on the owner's phone: Nina's item had just been
 * made (the footer said "Made by Nina"), so with nothing changed since, Save was off; and the label
 * was swapped in place from "Make item" to "Save" while the phone translated the page, which leaves
 * the old words in the translator's own tags beside the new ones. A new form also stayed grey until
 * both a title and a category were in.
 */
const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const dialog = WEB('pages', 'marketing', 'ContentItemDialog.tsx');
const page = WEB('pages', 'marketing', 'ContentPlannerPage.tsx');
const fnBody = (src: string, start: string) => src.slice(src.indexOf(start), src.indexOf('\n);', src.indexOf(start)));

describe('one Save, always called Save', () => {
  it('the label never changes and the browser does not translate it', () => {
    const footer = dialog.slice(dialog.indexOf('<DialogActions'), dialog.indexOf('</DialogActions>'));
    expect(footer).toMatch(/className="notranslate" translate="no"[^>]*>\s*Save\s*<\/Button>/);
    expect(dialog).not.toContain("'Make item'");
    expect(footer).not.toMatch(/item \? 'Save'/);
    // busy shows beside the word, it does not replace it
    expect(footer).toContain('startIcon={busy ? <CircularProgress');
  });

  it('the words that do change in the footer are each their own keyed element, swapped whole', () => {
    for (const k of ['saved', 'unsaved', 'empty']) expect(dialog).toContain(`key="${k}"`);
    expect(dialog).toContain('Saved{item?.createdBy');
    expect(dialog).toContain('Not saved yet');
    expect(dialog).toContain('Type a title or anything to save');
  });

  it('Save is on whenever there is something to save, for a new item and an edit alike', () => {
    expect(dialog).toContain("disabled={busy || loading || saveState !== 'unsaved'}");
    expect(dialog).toContain("item ? (dirtyKeys.length ? 'unsaved' : 'saved')");
    expect(dialog).toContain(": typedAnything(f) ? 'unsaved' : 'empty'");
  });

  it('a new item opened filled in (a calendar day, a position) has something to save once anything in it is changed', () => {
    // its filled-in day or type of work alone is not typed work: closing it asks nothing, as on an empty form
    expect(dialog).toContain("seed ? (dirtyKeys.length ? 'unsaved' : 'empty')");
    expect(dialog).toContain('formOf(item, meId, item ? undefined : seed)');
  });
});

describe('a new form saves with anything typed', () => {
  const typed = fnBody(dialog, 'export const typedAnything');
  it('Title and Category are no longer required', () => {
    expect(dialog).not.toMatch(/label="Title"[^\n]*required/);
    expect(dialog).not.toMatch(/label="Category"[^\n]*required/);
    expect(dialog).toContain('<MenuItem value=""><em>Not chosen yet</em></MenuItem>');
  });
  it('anything the person can type counts, as on the server', () => {
    for (const f of ['title', 'category', 'channels', 'project', 'publishAt', 'copyDueOn', 'designDueOn', 'designerId', 'approverId',
      'copyText', 'hashtags', 'visualGuide', 'canvaUrl', 'budget', 'budgetNote', 'marketingBudgetId']) expect(typed).toContain(`x.${f}`);
  });
  it('NEGATIVE: the writer and the approach, filled in for everyone, do not make an empty form saveable', () => {
    expect(typed).not.toContain('x.ownerId');
    expect(typed).not.toContain('x.approach');
  });
  it('closing with something unsaved asks first, so a stray tap loses nothing', () => {
    expect(dialog).toContain("if (saveState === 'unsaved' && !(await confirmAction(");
    expect(dialog).toContain('<Dialog open onClose={() => void tryClose()}');
  });
});

describe('a saved item is on the Board and the Calendar, and opens again', () => {
  it('the Calendar lists the items with no day above the month, each one opens', () => {
    const cal = page.slice(page.indexOf('function CalendarView'), page.indexOf('const DUTY_ICON'));
    expect(cal).toContain("items.filter((i) => !i.publishDay && i.status !== 'cancelled' && i.status !== 'published')");
    expect(cal).toContain('No day yet');
    expect(cal.indexOf('No day yet')).toBeLessThan(cal.indexOf('<MonthCalendar'));
    expect(cal).toContain('onClick={() => onOpen(it.id)}');
  });
  it('the Board has a Draft column, whatever the day', () => {
    expect(WEB('pages', 'marketing', 'contentPlanner.ts')).toMatch(/BOARD[^=]*=\s*\[\s*'draft'/);
  });
  it('a new item, once saved, is the item that is open: Back and a reload bring it back filled in', () => {
    expect(page).toContain('if (open && open.id === null) setOpenHere({ id: it.id });');
  });
});
