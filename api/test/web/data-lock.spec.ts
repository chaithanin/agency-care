import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import { EXPORT_ROLES } from '../../src/common/export-access';

/**
 * The data lock on the pages (owner, 2027-01-01): "only admin account can export files as those are
 * super confidential and no one can copy data ... in this system". Answers: Admin + Super admin only;
 * exports, print and file downloads locked; copying out blocked for everyone else; paste into boxes
 * kept. The lock runs against a small stand-in page here (the tests have no browser).
 */

const WEB = join(__dirname, '../../../web/src');
const read = (p: string) => readFileSync(join(WEB, p), 'utf8');

// ── a stand-in page: just what the lock touches ──────────────────────────────────────────────────
type Rec = Record<string, any>;
class FNode { parentElement: FElement | null = null; }
class FElement extends FNode {
  attrs: Record<string, string>;
  textContent = '';
  constructor(public tag: string, attrs: Record<string, string> = {}, parent: FElement | null = null) { super(); this.attrs = attrs; this.parentElement = parent; }
  hasAttribute(n: string) { return n in this.attrs; }
  setAttribute(n: string, v: string) { this.attrs[n] = v; }
  matches(sel: string) {
    return sel.split(',').map((s) => s.trim()).some((one) => {
      const m = /^\[([\w-]+)="([^"]*)"\]$/.exec(one);
      return m ? this.attrs[m[1]] === m[2] : this.tag === one;
    });
  }
  closest(sel: string): FElement | null { let e: FElement | null = this; while (e) { if (e.matches(sel)) return e; e = e.parentElement; } return null; }
  remove() { page.head = page.head.filter((x) => x !== this); }
}
class FInput extends FElement { readOnly = false; disabled = false; type = 'text'; constructor(attrs: Record<string, string> = {}, parent: FElement | null = null) { super('input', attrs, parent); } }
class FTextArea extends FElement { readOnly = false; disabled = false; constructor(parent: FElement | null = null) { super('textarea', {}, parent); } }
const realClicks: string[] = [];
const realDispatch: string[] = [];
class FAnchor extends FElement {
  href = '';
  constructor(attrs: Record<string, string> = {}, href = '') { super('a', attrs); this.href = href; }
  click() { realClicks.push(this.href); }
  dispatchEvent(ev: { type: string }) { realDispatch.push(ev.type); return true; }
}
const page = { head: [] as FElement[], classes: new Set<string>(), listeners: new Map<string, ((e: any) => void)[]>() };
const realOpen = jest.fn((..._a: unknown[]) => 'a window' as unknown);
const realPrint = jest.fn();
const realExec = jest.fn((cmd: string) => `ran ${cmd}`);
const realWrite = jest.fn(async (_t?: string) => undefined);
const realRead = jest.fn(async () => 'pasted text');
const g = globalThis as Rec;
Object.assign(g, { Node: FNode, Element: FElement, HTMLInputElement: FInput, HTMLTextAreaElement: FTextArea, HTMLAnchorElement: FAnchor });
g.document = {
  documentElement: { classList: { add: (c: string) => page.classes.add(c), remove: (c: string) => page.classes.delete(c) } },
  head: { appendChild: (el: FElement) => { page.head.push(el); } },
  createElement: (tag: string) => new FElement(tag),
  addEventListener: (type: string, fn: (e: any) => void, capture: boolean) => { expect(capture).toBe(true); page.listeners.set(type, [...(page.listeners.get(type) ?? []), fn]); },
  removeEventListener: (type: string, fn: (e: any) => void) => { page.listeners.set(type, (page.listeners.get(type) ?? []).filter((x) => x !== fn)); },
  execCommand: realExec,
};
g.window = { open: realOpen, print: realPrint };
(g.document as Rec).body = { appendChild: () => undefined };
g.URL = Object.assign(Object.create(URL), { createObjectURL: () => 'blob:https://app/saved', revokeObjectURL: () => undefined });
Object.defineProperty(g, 'navigator', { value: { clipboard: { writeText: realWrite, write: realWrite, readText: realRead } }, configurable: true });

const { lockData, isTypingBox, approvedCopy, approvedSave } = require('../../../web/src/utils/dataLock') as typeof import('../../../web/src/utils/dataLock');

const ev = (type: string, target: unknown, extra: Rec = {}) => ({ type, target, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...extra });
const fire = (type: string, target: unknown, extra: Rec = {}) => { const e = ev(type, target, extra); for (const l of page.listeners.get(type) ?? []) l(e); return e; };

let said = 0;
let viewed: string[] = [];
let unlock: () => void = () => undefined;
beforeEach(() => {
  said = 0; viewed = []; realClicks.length = 0; realDispatch.length = 0;
  [realOpen, realPrint, realExec, realWrite, realRead].forEach((f) => f.mockClear());
  unlock = lockData({ say: () => { said += 1; }, view: (a) => { viewed.push(a); }, refusal: 'Admin only' });
});
afterEach(() => unlock());

describe('copying out of the page', () => {
  const div = new FElement('div');
  it('NEGATIVE: copy and cut of page text are stopped, and the person is told', () => {
    expect(fire('copy', div).prevented).toBe(true);
    expect(fire('cut', div).prevented).toBe(true);
    const text = Object.assign(new FNode(), { parentElement: div });
    expect(fire('copy', text).prevented).toBe(true);
    expect(said).toBe(3);
  });
  it('a box the person types in keeps copy and cut of their own words', () => {
    expect(fire('copy', new FInput()).prevented).toBe(false);
    expect(fire('cut', new FTextArea()).prevented).toBe(false);
    expect(fire('copy', new FElement('span', {}, new FElement('div', { contenteditable: 'true' }))).prevented).toBe(false);
    expect(said).toBe(0);
  });
  it('NEGATIVE: a read-only or disabled box, or a button, is page text', () => {
    const ro = Object.assign(new FInput(), { readOnly: true });
    const off = Object.assign(new FTextArea(), { disabled: true });
    const check = Object.assign(new FInput(), { type: 'checkbox' });
    for (const t of [ro, off, check]) expect(isTypingBox(t as any)).toBe(false);
    expect(fire('copy', ro).prevented).toBe(true);
  });
  it('pasting is never touched: there is no paste listener at all', () => {
    expect(page.listeners.get('paste') ?? []).toEqual([]);
    expect(page.listeners.get('beforeinput') ?? []).toEqual([]);
  });
  it('NEGATIVE: no right-click menu outside a box; inside one it stays', () => {
    expect(fire('contextmenu', div).prevented).toBe(true);
    expect(fire('contextmenu', new FInput()).prevented).toBe(false);
  });
  it('NEGATIVE: a picture or a link cannot be dragged out; the app\'s own drag-and-drop still works', () => {
    expect(fire('dragstart', new FElement('img')).prevented).toBe(true);
    expect(fire('dragstart', new FElement('span', {}, new FElement('div', { draggable: 'true' }))).prevented).toBe(false);
  });
  it('NEGATIVE: the Copy buttons cannot write to the clipboard; reading it (paste) is left alone', async () => {
    await expect((navigator.clipboard as any).writeText('0812345678')).rejects.toThrow('Admin only');
    await expect((navigator.clipboard as any).write([])).rejects.toThrow('Admin only');
    expect(realWrite).not.toHaveBeenCalled();
    expect(await (navigator.clipboard as any).readText()).toBe('pasted text');
    expect((document as any).execCommand('copy')).toBe(false);
    expect((document as any).execCommand('cut')).toBe(false);
    expect((document as any).execCommand('insertText', false, 'x')).toBe('ran insertText');
    expect(said).toBe(4);
  });
  it('the page is not selectable, except the boxes; it prints blank', () => {
    expect(page.classes.has('data-locked')).toBe(true);
    const css = page.head.find((x) => 'data-lock' in x.attrs)!.textContent;
    expect(css).toMatch(/html\.data-locked body \{[^}]*user-select: none/);
    expect(css).toMatch(/input:not\(\[readonly\]\)[\s\S]*user-select: text/);
    expect(css).toMatch(/@media print \{\s*html\.data-locked body \{ display: none !important; \}/);
  });
});

describe('printing and saving files', () => {
  it('NEGATIVE: Ctrl or Cmd + P and + S do nothing but say why; other shortcuts pass', () => {
    expect(fire('keydown', null, { ctrlKey: true, key: 'p' }).prevented).toBe(true);
    expect(fire('keydown', null, { metaKey: true, key: 'S' }).prevented).toBe(true);
    expect(fire('keydown', null, { ctrlKey: true, key: 'k' }).prevented).toBe(false);
    expect(fire('keydown', null, { key: 'p' }).prevented).toBe(false);
    expect(said).toBe(2);
  });
  it('NEGATIVE: every print window (an empty one written into) is refused; print() does nothing', () => {
    expect(window.open('', '_blank', 'width=1100,height=800')).toBeNull();
    expect(window.open()).toBeNull();
    window.print();
    expect(realOpen).not.toHaveBeenCalled();
    expect(realPrint).not.toHaveBeenCalled();
    expect(said).toBe(3);
  });
  it('a page or a link in a new tab still opens; a file the page made opens on screen instead', () => {
    expect(window.open('/customers/c1', '_blank')).toBe('a window');
    expect(window.open('blob:https://app/123', '_blank', 'noopener')).toBeNull();
    expect(realOpen).toHaveBeenCalledTimes(1);
    expect(viewed).toEqual(['blob:https://app/123']);
  });
  it('NEGATIVE: an export saving through a link it never puts in the page is refused', () => {
    const save = new FAnchor({ download: 'report.csv' }, 'blob:https://app/csv');
    save.click();
    expect(save.dispatchEvent({ type: 'click' } as any)).toBe(false);
    expect(realClicks).toEqual([]);
    expect(realDispatch).toEqual([]);
    expect(said).toBe(2);
  });
  it('a file link opens on screen; an ordinary link is clicked as before', () => {
    new FAnchor({ target: '_blank' }, 'blob:https://app/pdf').click();
    new FAnchor({}, 'https://maps.example/pin').click();
    expect(viewed).toEqual(['blob:https://app/pdf']);
    expect(realClicks).toEqual(['https://maps.example/pin']);
    expect(new FAnchor({}, '/home').dispatchEvent({ type: 'click' } as any)).toBe(true);
  });
  it('NEGATIVE: a download link in the page is stopped when pressed', () => {
    const a = new FAnchor({ download: '' }, '/files/x.pdf');
    expect(fire('click', new FElement('span', {}, a)).prevented).toBe(true);
    expect(fire('click', new FAnchor({}, 'blob:https://app/9')).prevented).toBe(true);
    expect(viewed).toEqual(['blob:https://app/9']);
    expect(fire('click', new FAnchor({}, '/deals')).prevented).toBe(false);
  });
});

describe('the one way out: Marketing staff posting by hand (owner, 2027-01-01)', () => {
  it('the guided task copies a caption and saves a picture while everything else stays locked', async () => {
    await approvedCopy('New year, new view');
    expect(realWrite).toHaveBeenCalledWith('New year, new view');
    approvedSave({} as Blob, 'post-1.jpg');
    expect(realClicks).toEqual(['blob:https://app/saved']);
    // and the lock still holds for everything else
    await expect((navigator.clipboard as any).writeText('x')).rejects.toThrow('Admin only');
    new FAnchor({ download: 'x.csv' }, 'blob:2').click();
    expect(realClicks).toEqual(['blob:https://app/saved']);
    expect(said).toBe(2);
  });
  it('a link the approved save made is not stopped by the page\'s click check', () => {
    expect(fire('click', new FAnchor({ download: 'p.jpg', 'data-approved-save': '' }, 'blob:3')).prevented).toBe(false);
  });
  it('only the Social Center\'s guided task uses it, and only for Marketing staff or an export account', () => {
    const users = files(WEB).map((f) => relative(WEB, f).replace(/\\/g, '/')).filter((f) => /\bapproved(Copy|Save)\(/.test(read(f)));
    expect(users).toEqual(['pages/social-center/GuidedTaskDrawer.tsx']);
    const drawer = read('pages/social-center/GuidedTaskDrawer.tsx');
    expect(drawer).toMatch(/const postByHand = useMayPostByHand\(\);/);
    expect(drawer.match(/\{postByHand && /g)).toHaveLength(2);
    const rule = read('auth/exportAccess.tsx');
    expect(rule).toMatch(/return mayExport\(user\) \|\| user\.role === 'marketing' \|\| \(user\.additionalRoles \?\? \[\]\)\.includes\('marketing'\)\s*\|\| user\.employee\?\.department\?\.code === 'MARKETING';/);
  });
});

describe('taking the lock off', () => {
  it('puts every piece back as it was', async () => {
    unlock();
    unlock = () => undefined;
    expect(page.classes.has('data-locked')).toBe(false);
    expect(page.head.filter((x) => 'data-lock' in x.attrs)).toEqual([]);
    expect([...page.listeners.values()].flat()).toEqual([]);
    expect(window.open('', '_blank')).toBe('a window');
    window.print();
    expect(realPrint).toHaveBeenCalledTimes(1);
    new FAnchor({ download: 'x.csv' }, 'blob:1').click();
    expect(realClicks).toEqual(['blob:1']);
    await (navigator.clipboard as any).writeText('ok');
    expect(realWrite).toHaveBeenCalledWith('ok');
    expect((document as any).execCommand('copy')).toBe('ran copy');
    expect(said).toBe(0);
  });
});

// ── where it is put on, and who gets it ──────────────────────────────────────────────────────────
describe('wired in', () => {
  it('the pages and the server agree on who may take data out', () => {
    const m = /export const EXPORT_ROLES = \[([^\]]*)\]/.exec(read('auth/exportAccess.tsx'));
    expect(m![1].split(',').map((x) => x.trim().replace(/'/g, ''))).toEqual([...EXPORT_ROLES]);
    expect(read('auth/exportAccess.tsx')).toMatch(/includes\(user\.role\)/);
  });
  it('the guard is put on for every signed-in page, before the daily data notice', () => {
    const app = read('App.tsx');
    const tree = app.slice(app.indexOf('const tree = ('));
    expect(tree.indexOf('<DataGuard />')).toBeGreaterThan(-1);
    expect(tree.indexOf('<DataGuard />')).toBeLessThan(tree.indexOf('<DataNoticeGate>'));
    const guard = read('components/DataGuard.tsx');
    expect(guard).toMatch(/const locked = !!user && !mayExport\(user\);/);
    expect(guard).toMatch(/lockData\(\{ say, view:/);
  });
  it('the top bar\'s Export PDF and Export CSV, and the shared export buttons, are hidden', () => {
    const layout = read('components/Layout.tsx');
    const bar = layout.slice(layout.indexOf('{canExport && (<>'), layout.indexOf('</>)}'));
    expect(bar).toContain('onClick={handleExportPdf}');
    expect(bar).toContain('onClick={handleExportCsv}');
    expect(layout.split('onClick={handleExportPdf}')).toHaveLength(2);
    expect(read('components/ExportPdfButton.tsx')).toMatch(/if \(!canExport\) return null;/);
    expect(read('utils/pdf.tsx')).toMatch(/if \(!canExport\) return null;/);
  });
});

// ── every page that makes a file hides its button for everyone else ───────────────────────────────
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx$/.test(n) ? [p] : [];
  });
}
const MAKES_A_FILE = /\b(exportCsv|exportTableToPdf|exportElementToPdf|openDataReport|exportDataCsv|exportPageTableToCsv|exportPageTableToReport|saveAuthedFile|openStyledReport|openActivityReport|openSiteVisitReport|printQrLabels|exportLetterToPdf|downloadExport)\(|\.download = |window\.print\(\)|navigator\.clipboard\.write/;
// where the file is made for a button that hides itself, or a page only an export account reaches
const SELF_HIDING = new Set(['components/ExportPdfButton.tsx', 'utils/pdf.tsx', 'components/Layout.tsx']);
describe('the buttons', () => {
  it('every page or component that makes a file, prints or copies also hides that control', () => {
    const open = files(WEB)
      .map((f) => relative(WEB, f).replace(/\\/g, '/'))
      .filter((f) => !SELF_HIDING.has(f) && !f.startsWith('utils/'))
      .filter((f) => MAKES_A_FILE.test(read(f)))
      .filter((f) => !/\b(ExportOnly|useCanExport|mayExport)\b/.test(read(f)));
    expect(open).toEqual([]);
  });
});
