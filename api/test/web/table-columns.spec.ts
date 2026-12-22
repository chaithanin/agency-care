import * as fs from 'fs';
import * as path from 'path';

/**
 * Drag a heading, hide and show columns, on every table (owner, 2026-12-21: "ให้สามารถ drag and drop
 * และสามารถซ่อนหรือแสดงได้ ทุกหน้าที่มี").
 *
 * No page asks for it: the theme gives every MUI table the parts that do it. So it is lost for the
 * whole app at once if one of these lines goes, and for one table if a page opts out or brings
 * cells the row cannot see. The rules themselves are in `column-layout.spec.ts`.
 */
const src = path.join(__dirname, '..', '..', '..', 'web', 'src');
const read = (p: string) => fs.readFileSync(path.join(src, p), 'utf8');
const pages: string[] = [];
(function walk(dir: string) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p); else if (f.name.endsWith('.tsx')) pages.push(p);
  }
})(src);
const texts = pages.map((p) => ({ page: path.relative(src, p).replace(/\\/g, '/'), text: fs.readFileSync(p, 'utf8') }));

describe('every table has it', () => {
  it('through the theme', () => {
    const theme = read('theme/ThemeContext.tsx');
    expect(theme).toMatch(/MuiTable: \{ defaultProps: \{ component: ColumnTable \}/);
    expect(theme).toMatch(/MuiTableHead: \{ defaultProps: \{ component: ColumnTableHead \}/);
    expect(theme).toMatch(/MuiTableRow: \{ defaultProps: \{ component: ColumnTableRow \}/);
  });

  it('turned on once, for the staff app, with the button in the top bar', () => {
    const layout = read('components/Layout.tsx');
    expect(layout).toMatch(/<TableColumns userId=\{user\?\.id \?\? ''\}>/);
    expect(layout).toMatch(/<PageColumnsButton /);
  });

  it('and no page opts out by drawing a table, a heading or a row with something else', () => {
    const out = texts.filter(({ text }) => /<Table(Head|Row)?\s[^>]*\bcomponent=/.test(text)).map((x) => x.page);
    expect(out).toEqual([]);
  });

  it('and no page has a second set of column settings', () => {
    expect(texts.filter(({ text }) => /useTablePrefs|ColumnsMenu/.test(text)).map((x) => x.page)).toEqual([]);
  });
});

describe('a table still belongs to its page', () => {
  const part = read('components/table/ColumnTable.tsx');

  it('is drawn as the page wrote it until someone changes it', () => {
    expect(part).toMatch(/layout \? arrange\(cellsOf\(children\), layout\) : children/);
    expect(part).toMatch(/layout \? arrange\(cells, layout, true\) : children/);
  });

  it('keeps one person\'s columns apart from the next person\'s on the same computer', () => {
    expect(part).toMatch(/createColumnStore\(window\.localStorage, STORE_PREFIX \+ userId\)/);
  });

  it('can be changed without a mouse', () => {
    expect(part).toMatch(/aria-label=\{`Move \$\{c\.name\} earlier`\}/);
    expect(part).toMatch(/aria-label=\{`Move \$\{c\.name\} later`\}/);
  });

  it('leaves the button out of a printed page and an exported PDF', () => {
    expect(part).toMatch(/data-html2canvas-ignore="true"/);
    expect(part).toMatch(/'@media print': \{ 'caption\.ac-columns': \{ display: 'none' \} \}/);
  });
});
