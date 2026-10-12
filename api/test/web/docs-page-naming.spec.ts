import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * FR24 - three names for one page, and none of them matched its content (2026-10-12).
 *
 * Reproduced on the live system before the rename:
 *
 *   navigation menu   "Documents"
 *   page heading      "Document Center"
 *   actual content    SVA / SVR / MPA, with Employee and Signatures columns, holding 0 records
 *
 * `/docs` is not a document library. It builds three signed staff forms: Site Visit Assignment,
 * Site Visit Completion Report and Monthly Performance Acknowledgement. A person clicking
 * "Documents" expecting files got an empty form builder and reported the page as broken - which is
 * exactly what the requirements document describes, and what it asked discovery to identify.
 *
 * Files DO exist, under the same word, on the Documents tab of an agency record and of an employee
 * record. Those tabs keep the name because for them it is correct. Only the form builder is renamed.
 *
 * The ROUTE is deliberately unchanged. `/docs` is in people's bookmarks and in links already sent;
 * breaking it would turn a naming complaint into a dead link.
 */

const WEB = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const NEW = 'Signed Forms';

describe('the page says what it is', () => {
  it('the heading is no longer Document Center', () => {
    const src = WEB('pages', 'DocsPage.tsx');
    expect(src).toContain(`<Typography variant="h5" fontWeight={700}>${NEW}</Typography>`);
    // Checked outside comments only. The doc comment above the heading quotes the old name to
    // record what this was renamed FROM, and that explanation is worth keeping - a blanket
    // not.toContain would force it out.
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(code).not.toContain('Document Center');
  });

  it('the subtitle names the three forms in words, not just initials', () => {
    // "SVA / SVR / MPA" means nothing to somebody who has not used the page before.
    const src = WEB('pages', 'DocsPage.tsx');
    expect(src).toContain('Site visit assignments, completion reports and monthly performance');
  });

  it('it points at where files actually are', () => {
    // The rename alone would leave the original question unanswered: then where ARE my files?
    const src = WEB('pages', 'DocsPage.tsx');
    expect(src).toContain("that record's own Documents tab");
  });

  it('an exported file is not called documents either', () => {
    const src = WEB('pages', 'DocsPage.tsx');
    expect(src).toContain('filename="signed-forms"');
    expect(src).not.toContain('filename="documents"');
  });
});

describe('every entry point agrees', () => {
  it('both menus - manager and sales - use the new name', () => {
    const src = WEB('components', 'Layout.tsx');
    const hits = src.split(`{ to: '/docs', label: '${NEW}'`).length - 1;
    expect(hits).toBe(2);
    expect(src).not.toContain("{ to: '/docs', label: 'Documents'");
  });

  it.each([
    ['DocCreatePage.tsx'],
    ['DocDetailPage.tsx'],
  ])('%s breadcrumbs and back action use the new name', (file) => {
    const src = WEB('pages', file);
    expect(src).toContain(`{ label: '${NEW}', to: '/docs' }`);
    expect(src).toContain(`Back to ${NEW}`);
    expect(src).not.toContain("{ label: 'Documents', to: '/docs' }");
    expect(src).not.toContain('Back to Documents');
  });

  it('the i18n entry is renamed in both language blocks', () => {
    const src = WEB('i18n.tsx');
    expect(src.split(`'doc.center': '${NEW}'`).length - 1).toBe(2);
    expect(src).not.toContain("'doc.center': 'Document Center'");
  });
});

describe('what must NOT change', () => {
  it('the route stays /docs, because it is already bookmarked and linked', () => {
    const app = WEB('App.tsx');
    expect(app).toContain('path="/docs"');
    expect(app).toContain('path="/docs/new"');
    expect(app).toContain('path="/docs/:id"');
  });

  it('the agency record keeps its Documents tab - there, the word is correct', () => {
    const src = WEB('pages', 'AgencyDetailPage.tsx');
    expect(src).toContain("'Documents'");
    expect(src).toContain('AgencyDocumentsTab');
  });

  it('the employee record keeps its Documents tab for the same reason', () => {
    const src = WEB('pages', 'EmployeeFilePage.tsx');
    expect(src).toContain("label: 'Documents'");
  });

  it('the three form types keep their own names', () => {
    // The rename is of the container, not of the forms inside it.
    const src = WEB('pages', 'DocCreatePage.tsx');
    expect(src).toContain("sva: 'Site Visit Assignment'");
    expect(src).toContain("svr: 'Site Visit Completion Report'");
    expect(src).toContain("mpa: 'Monthly Performance Acknowledgement'");
  });
});
