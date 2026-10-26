import * as fs from 'fs';
import * as path from 'path';

/**
 * Print a deal on ONE A4 page (owner, 2026-10-26).
 *
 * Measured in a browser before these were written, with a worst-case deal — every free-text field
 * ~1,850 characters, three projects, three tags, long names:
 *
 *   sheet box      718 × 1047 px   = exactly 190mm × 277mm, the A4 content area inside a 10mm margin
 *   content ends   890 px          = 85% of the page, footer included
 *   scrollHeight   == clientHeight = nothing escaped the box
 *   both free-text blocks clamped (181px shown of 246 and 493), and the sheet said so
 *
 * These pin the four things that, if changed, break the one-page guarantee silently — a printout
 * is paper, so nobody finds out until it is already in somebody's hand.
 */
const repo = (...p: string[]) => path.join(__dirname, '..', '..', '..', ...p);
const SHEET = fs.readFileSync(repo('web', 'src', 'components', 'DealPrintSheet.tsx'), 'utf8');
const PAGE = fs.readFileSync(repo('web', 'src', 'pages', 'DealsPage.tsx'), 'utf8');

describe('the page can only ever be one page', () => {
  it('the sheet is a fixed box of the A4 content area', () => {
    expect(SHEET).toMatch(/width: '190mm', height: '277mm'/);
    expect(SHEET).toMatch(/@page \{ size: A4 portrait; margin: 10mm; \}/);
  });

  it('with overflow hidden — the hard guarantee, not a hope that content stays short', () => {
    const style = SHEET.slice(SHEET.indexOf("width: '190mm'") - 200, SHEET.indexOf("width: '190mm'") + 200);
    expect(style).toMatch(/overflow: 'hidden'/);
  });

  it('the app is removed from the print flow with display:none, not visibility:hidden', () => {
    // visibility KEEPS the layout: printing from the long deals board would give the sheet on page
    // one followed by as many blank pages as the board is tall.
    //
    // Scoped to the style constant, not the whole file: the first version of this assertion
    // matched the sentence above explaining why visibility is wrong — a guard that fails on its
    // own prose, which is a thing I have now done twice.
    const style = SHEET.slice(SHEET.indexOf('export const DEAL_PRINT_STYLE'), SHEET.indexOf('const dash ='));
    expect(style).toMatch(/#root \{ display: none !important; \}/);
    expect(style).not.toMatch(/visibility: hidden/);
  });

  it('so the sheet must be a SIBLING of #root, which means a portal to document.body', () => {
    expect(SHEET).toMatch(/createPortal\(/);
    expect(SHEET).toMatch(/\), document\.body\);/);
  });
});

describe('trimming is admitted, never silent', () => {
  it('the free-text blocks are clamped by lines AND by height', () => {
    expect(SHEET.match(/WebkitLineClamp: 11/g)).toHaveLength(2);
    expect(SHEET.match(/maxHeight: '50mm'/g)).toHaveLength(2);
  });

  it('and the threshold is the measured fit, not a guess', () => {
    // 1,260 characters fit eleven lines at 190mm / 8.5pt / 1.45; 1,200 is that with a margin, so
    // the notice under-fires rather than sending somebody to look for text that was never cut
    expect(SHEET).toMatch(/const CLAMP_CHARS = \{ objection: 1200, report: 1200 \}/);
    expect(SHEET).toMatch(/MEASURED rather than guessed/);
  });

  it('the footer says when something was trimmed, and where to read the rest', () => {
    expect(SHEET).toMatch(/Long text was trimmed to fit one page/);
    expect(SHEET).toMatch(/open the deal in Agency Care for the full text/);
  });
});

describe('it prints the deal, not the form', () => {
  it('the sheet is its own document — no inputs, no selects, no buttons', () => {
    for (const tag of ['<TextField', '<Select', '<Button', '<input', '<select']) {
      expect(SHEET).not.toContain(tag);
    }
  });

  it('an empty field reads as a dash rather than an empty control', () => {
    expect(SHEET).toMatch(/const dash = /);
    expect(SHEET).toMatch(/\? '—' : s/);
  });

  it('it is hidden on screen, so the drawer does not show the deal twice', () => {
    expect(SHEET).toMatch(/display: 'none',/);
  });
});

describe('the Print button', () => {
  it('is in the deal drawer and calls the browser', () => {
    expect(PAGE).toMatch(/onClick=\{\(\) => window\.print\(\)\}/);
  });

  it('is DISABLED while the form holds unsaved edits', () => {
    // printing the saved deal while the screen shows something else hands somebody paper that
    // disagrees with the app, and paper outlives the tab it came from
    expect(PAGE).toMatch(/onClick=\{\(\) => window\.print\(\)\} disabled=\{dirty\}/);
    expect(PAGE).toMatch(/Save first — printing would show the saved deal, not your edits/);
  });

  it('the sheet is mounted OUTSIDE the MUI Dialog', () => {
    const dialogEnd = PAGE.indexOf('</Dialog>');
    const sheetAt = PAGE.indexOf('<DealPrintSheet');
    expect(dialogEnd).toBeGreaterThan(-1);
    expect(sheetAt).toBeGreaterThan(dialogEnd);
  });
});
