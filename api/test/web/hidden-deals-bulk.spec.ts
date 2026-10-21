import * as fs from 'fs';
import * as path from 'path';

/**
 * The button on "Deals the board does not show" moves imported history back into every report in
 * the system. On production the list holds 314 of them, worth about 1.1 billion baht.
 *
 * The header checkbox used to tick all 314 at once, and the confirm dialog said only how many —
 * so one click and one "yes" was the whole distance between reading the page and changing every
 * past month's figures. Nothing about that was reversible from the screen.
 *
 * This does not take the power away. It makes the size of what is about to happen impossible to
 * miss, and it makes selecting everything take as many decisions as there are pages.
 */
const PAGE = fs.readFileSync(
  path.join(__dirname, '..', '..', '..', 'web', 'src', 'pages', 'HiddenDealsPage.tsx'), 'utf8');

describe('selecting everything is not one click', () => {
  it('the header checkbox covers this page, not the whole list', () => {
    expect(PAGE).toMatch(/const pageShowable = useMemo/);
    expect(PAGE).not.toMatch(/setPicked\(e\.target\.checked \? showable\.map/);
  });

  it('it adds to what is already picked rather than replacing it', () => {
    // paging through and ticking each page has to accumulate, or paging would undo the last page
    expect(PAGE).toMatch(/\[\.\.\.new Set\(\[\.\.\.picked, \.\.\.pageShowable\.map/);
  });

  it('unticking it only releases this page', () => {
    expect(PAGE).toMatch(/picked\.filter\(\(id\) => !pageShowable\.some/);
  });

  it('the table is paged, so 314 rows are not one scroll and one checkbox', () => {
    expect(PAGE).toMatch(/usePagination\(board\?\.deals \?\? \[\], 'deals\.hidden'\)/);
    expect(PAGE).toMatch(/pg\.pageRows\.map/);
    expect(PAGE).toMatch(/<TablePager \{\.\.\.pg\.pager\} \/>/);
  });
});

describe('the size of what is about to happen is on the screen', () => {
  it('the toolbar shows the money, not only the count', () => {
    // "12 selected" does not tell anybody whether that is four deals or four hundred million baht
    expect(PAGE).toMatch(/\{picked\.length\} selected\{picked\.length > 0 && ` · \$\{formatMoney\(pickedValue\)\}`\}/);
  });

  it('the dialog leads with the money', () => {
    expect(PAGE).toMatch(/message: `\$\{formatMoney\(pickedValue\)\} of deals\./);
  });

  it('a bulk selection changes the dialog, not just its text', () => {
    // a different confirm label means the muscle memory of clicking "Show on the board" does not
    // carry you through the one that matters
    expect(PAGE).toMatch(/confirmLabel: picked\.length > BULK \? `Yes, show all \$\{picked\.length\}`/);
    expect(PAGE).toMatch(/destructive: picked\.length > BULK/);
  });

  it('and it says the past months move too, and that undoing is per deal', () => {
    expect(PAGE).toMatch(/figures for every past month move with them/);
    expect(PAGE).toMatch(/Undoing it means editing each deal back/);
  });

  it('the threshold is named once', () => {
    expect([...PAGE.matchAll(/const BULK = \d+;/g)]).toHaveLength(1);
  });
});
