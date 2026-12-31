import * as fs from 'fs';
import * as path from 'path';
import { KEPT_OUT_OF_TRANSLATION, NO_TRANSLATE, keepOutOfTranslation } from '../../../web/src/theme/noTranslate';

/**
 * Buttons and labels stay out of page translation (owner, 31 Dec 2026: "Protect buttons only").
 * A phone translating the page wrapped a button's words in its own tags, and when the label changed
 * the old words stayed beside the new ones ("Make itemSave"). The controls are marked "do not
 * translate" once, in the theme; body text, records and Thai content are still translated.
 *
 * The components are drawn for real (MUI from the web app, on the server) with the theme's defaults.
 */
const WEB = path.resolve(__dirname, '../../../web');
const fromWeb = (m: string) => require(require.resolve(m, { paths: [WEB] }));
const React = fromWeb('react');
const { renderToStaticMarkup } = fromWeb('react-dom/server');
const mui = fromWeb('@mui/material');
const h = React.createElement;
const read = (p: string) => fs.readFileSync(path.join(WEB, p), 'utf8');

/** The opening tag of the element carrying `data-testid="id"`. */
function tagOf(html: string, id: string): string {
  const m = new RegExp(`<[a-z][a-z0-9]*\\b[^>]*data-testid="${id}"[^>]*>`).exec(html);
  if (!m) throw new Error(`no element ${id} in the page`);
  return m[0];
}
const keptOut = (tag: string) => /\btranslate="no"/.test(tag);
const classed = (tag: string) => /\bclass="[^"]*\bnotranslate\b/.test(tag);

function draw(...children: unknown[]): string {
  const theme = mui.createTheme({
    components: keepOutOfTranslation({ MuiButton: { defaultProps: { disableElevation: true } } }),
  });
  return renderToStaticMarkup(h(mui.ThemeProvider, { theme }, h('div', null, ...children)));
}

describe('buttons and labels are kept out of page translation', () => {
  const page = draw(
    h(mui.Button, { 'data-testid': 'button' }, 'Make item'),
    h(mui.IconButton, { 'data-testid': 'icon', 'aria-label': 'Close' }, 'x'),
    h(mui.Fab, { 'data-testid': 'fab', 'aria-label': 'Add' }, '+'),
    h(mui.ToggleButton, { 'data-testid': 'toggle', value: 'board' }, 'Board'),
    h(mui.Tab, { 'data-testid': 'tab', label: 'Calendar' }),
    h(mui.Chip, { 'data-testid': 'chip', label: 'Draft 11' }),
    h(mui.Chip, { 'data-testid': 'click-chip', label: 'Copy ready', onClick: () => undefined }),
    h(mui.MenuItem, { 'data-testid': 'menu', value: 'a' }, 'Festival & seasonal'),
    h(mui.DialogActions, { 'data-testid': 'footer' },
      h(mui.Typography, { 'data-testid': 'footer-caption' }, 'Not saved yet')),
    h(mui.TextField, { select: true, label: 'Category', value: 'a', 'data-testid': 'field' },
      h(mui.MenuItem, { value: 'a' }, 'Festival & seasonal')),
    // ordinary text, records and fields: translated as before
    h(mui.Typography, { 'data-testid': 'heading', variant: 'h5' }, 'Content Planner'),
    h(mui.Typography, { 'data-testid': 'body' }, 'Copy, design, approval and publishing, on time.'),
    h(mui.Paper, { 'data-testid': 'card' }, 'Weekly project spotlight'),
    h(mui.ListItemText, { 'data-testid': 'list', primary: 'Sea view launch' }),
    h(mui.Alert, { 'data-testid': 'alert', severity: 'info' }, 'Reminders go out the day before.'),
    h(mui.TextField, { 'data-testid': 'title-field', label: 'Title', value: 'โปรโมชั่น' }),
    h(mui.Table, null, h(mui.TableBody, null, h(mui.TableRow, null,
      h(mui.TableCell, { 'data-testid': 'cell' }, 'Mint Sample')))),
  );

  it.each(['button', 'icon', 'fab', 'toggle', 'tab', 'chip', 'click-chip', 'menu', 'footer'])(
    '%s carries both marks: translate="no" and the notranslate class',
    (id) => {
      const tag = tagOf(page, id);
      expect(keptOut(tag)).toBe(true);
      expect(classed(tag)).toBe(true);
    },
  );

  it('a dialog footer covers what is written in it, not only its buttons', () => {
    const footer = page.slice(page.indexOf('data-testid="footer"'));
    expect(footer.indexOf('Not saved yet')).toBeGreaterThan(-1);
    expect(footer.indexOf('Not saved yet')).toBeLessThan(footer.indexOf('</div>'));
  });

  it('a drop-down keeps the choice it shows out of translation, but not its label', () => {
    const field = page.slice(page.indexOf('data-testid="field"'));
    const shown = /<div[^>]*role="combobox"[^>]*>/.exec(field)?.[0] ?? '';
    expect(shown).not.toBe('');
    expect(keptOut(shown)).toBe(true);
    expect(classed(shown)).toBe(true);
    const label = /<label[^>]*>/.exec(field)?.[0] ?? '';
    expect(label).not.toBe('');
    expect(keptOut(label)).toBe(false);
  });

  it('NEGATIVE: headings, body text, cards, lists, alerts, typed fields and table cells are still translated', () => {
    for (const id of ['heading', 'body', 'card', 'list', 'alert', 'title-field', 'cell']) {
      const tag = tagOf(page, id);
      expect({ id, keptOut: keptOut(tag), classed: classed(tag) }).toEqual({ id, keptOut: false, classed: false });
    }
    // only the controls carry the mark: 9 above, plus the drop-down's shown choice
    expect(page.match(/\btranslate="no"/g)).toHaveLength(10);
  });

  it('a control with a class of its own still carries the web mark; one page can turn it back on', () => {
    const own = draw(h(mui.Button, { 'data-testid': 'own', className: 'wide' }, 'Save'));
    const ownTag = tagOf(own, 'own');
    expect(keptOut(ownTag)).toBe(true);
    expect(ownTag).toMatch(/class="[^"]*\bwide\b/);
    const back = draw(h(mui.Button, { 'data-testid': 'back', translate: 'yes' }, 'Translate me'));
    expect(keptOut(tagOf(back, 'back'))).toBe(false);
  });

  it('the theme default the app already had is kept beside the marks', () => {
    const c = keepOutOfTranslation({ MuiButton: { defaultProps: { disableElevation: true }, styleOverrides: { root: {} } } }) as any;
    expect(c.MuiButton.defaultProps).toEqual({ ...NO_TRANSLATE, disableElevation: true });
    expect(c.MuiButton.styleOverrides).toEqual({ root: {} });
  });

  it('the list is the controls only, never a body-text component', () => {
    expect([...KEPT_OUT_OF_TRANSLATION].sort()).toEqual([
      'MuiButton', 'MuiChip', 'MuiDialogActions', 'MuiFab', 'MuiIconButton', 'MuiMenuItem', 'MuiTab', 'MuiToggleButton',
    ]);
    for (const body of ['MuiTypography', 'MuiPaper', 'MuiCard', 'MuiTableCell', 'MuiListItemText', 'MuiListItemButton', 'MuiAlert', 'MuiInputLabel', 'MuiFormLabel', 'MuiTooltip', 'MuiDialogContent']) {
      expect(KEPT_OUT_OF_TRANSLATION as readonly string[]).not.toContain(body);
    }
  });
});

describe('it is on for the whole app', () => {
  it('the app theme passes every component through keepOutOfTranslation', () => {
    const src = read('src/theme/ThemeContext.tsx');
    expect(src).toMatch(/import \{ keepOutOfTranslation \} from '\.\/noTranslate';/);
    expect(src).toMatch(/components: keepOutOfTranslation\(\{/);
  });

  it('the phone page bar (search, dates, filters, + Add, tabs) carries both marks', () => {
    const src = read('src/components/pageBar/PageBar.tsx');
    expect(src).toMatch(/role="toolbar" aria-label="Search, filters and add" translate="no" className="notranslate"/);
  });

  it('NEGATIVE: the page itself is left as it is: lang="th", no blanket mark, the crash guard first', () => {
    const html = read('index.html');
    expect(html).toMatch(/<html lang="th"/);
    expect(html).not.toMatch(/translate="no"|notranslate/);
    expect(read('src/components/Layout.tsx')).not.toMatch(/translate="no"/);
    expect(read('src/main.tsx').split('\n')[0]).toMatch(/import '\.\/utils\/translatePatch'/);
  });
});
