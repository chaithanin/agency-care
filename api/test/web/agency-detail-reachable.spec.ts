import * as fs from 'fs';
import * as path from 'path';

/**
 * The agency page had four new tabs on it and no way in.
 *
 * Every list of agencies opened something else when you clicked a row — the Master Agency
 * table opened the history dialog (the same thing the code beside it and the History button
 * at the end of the row already did), and the salesperson's list opened the edit dialog.
 * Only the phone card layout linked to `/agencies/:id`, so on a desktop the page was
 * reachable only by typing the URL.
 */

const PAGES = path.join(__dirname, '..', '..', '..', 'web', 'src', 'pages');
const read = (f: string) => fs.readFileSync(path.join(PAGES, f), 'utf8');

/** `/agencies/:id` — the profile. `/agencies/:id/form` is the edit form, which is not the same thing. */
const opensProfile = (src: string) =>
  [...src.matchAll(/navigate\(`\/agencies\/\$\{[^`]*}`\)/g)].length;

describe('the agency page is reachable from every list of agencies', () => {
  it('Master Agency opens it from both the table and the phone cards', () => {
    expect(opensProfile(read('AgenciesPage.tsx'))).toBeGreaterThanOrEqual(2);
  });

  it("the salesperson's list opens it from both layouts too", () => {
    expect(opensProfile(read('SalesAgencyListPage.tsx'))).toBeGreaterThanOrEqual(2);
  });

  it('no agency name anywhere opens the history dialog instead of the page', () => {
    // the exact shape of the bug: a clickable name wired straight to the history dialog
    const nameOpensHistory = /setTimelineFor\(a\)}>\s*\{a\.name}/;
    expect(read('AgenciesPage.tsx')).not.toMatch(nameOpensHistory);
  });

  it('every clickable agency name opens the agency page', () => {
    const src = read('AgenciesPage.tsx');
    const names = [...src.matchAll(/\{a\.name}/g)].length;
    expect(names).toBeGreaterThan(0);
    // each rendering of the name that is clickable carries the navigation
    const clickableNames = [...src.matchAll(/navigate\(`\/agencies\/\$\{a\.id}`\)[\s\S]{0,400}?\{a\.name}/g)].length;
    expect(clickableNames).toBeGreaterThanOrEqual(2);
  });

  it('the history dialog is still reachable, from the code and the History button', () => {
    const src = read('AgenciesPage.tsx');
    // through openHistory since 2026-12-25, which keeps the open History for Back
    expect([...src.matchAll(/openHistory\(a\)/g)].length).toBeGreaterThanOrEqual(2);
  });

  it('opening the profile is reachable from the keyboard, not only by mouse', () => {
    const src = read('AgenciesPage.tsx');
    expect(src).toMatch(/role="link"[\s\S]{0,200}tabIndex=\{0}/);
    expect(src).toContain('onKeyDown');
  });

  it("the salesperson's edit dialog was not taken away to make room", () => {
    // the link was added beside the name, not instead of it
    expect(read('SalesAgencyListPage.tsx')).toContain('setEditFor(a)');
  });
});
