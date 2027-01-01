import * as fs from 'fs';
import * as path from 'path';
import {
  MENU_COLORS, NO_MENU_PREFS, menuPrefsKey, movePin, nudgePin, pageColor, parseMenuPrefs, pinPage, setPageColor, unpinPage,
} from '../../../web/src/utils/menuPrefs';

/**
 * Pinned pages and page colours in the left menu (owner, 2026-12-28): "add option to pin page, and
 * to unpin, so we can pin pages, or we can change the color of the page text here in the menu, we can
 * pin as much as pages we want, it will show on the top of the menu and we can drag the order of them".
 */
const web = (...p: string[]) => fs.readFileSync(path.join(__dirname, '..', '..', '..', 'web', 'src', ...p), 'utf8');
const LAYOUT = web('components', 'Layout.tsx');
const PINS = web('components', 'MenuPins.tsx');

describe('pinning pages', () => {
  it('pins as many pages as the person likes, each once, newest last', () => {
    let p = NO_MENU_PREFS;
    for (const to of ['/visits', '/deals', '/agencies', '/tasks', '/home', '/chat', '/news', '/plans']) p = pinPage(p, to);
    p = pinPage(p, '/visits');
    expect(p.pins).toEqual(['/visits', '/deals', '/agencies', '/tasks', '/home', '/chat', '/news', '/plans']);
  });

  it('unpins one page and leaves the rest in their order', () => {
    const p = unpinPage({ pins: ['/a', '/b', '/c'], colors: {} }, '/b');
    expect(p.pins).toEqual(['/a', '/c']);
    expect(unpinPage(p, '/zzz')).toBe(p);
  });

  it('a drag puts the page where it was dropped', () => {
    const p = { pins: ['/a', '/b', '/c', '/d'], colors: {} };
    expect(movePin(p, p.pins, 3, 0).pins).toEqual(['/d', '/a', '/b', '/c']);
    expect(movePin(p, p.pins, 0, 2).pins).toEqual(['/b', '/c', '/a', '/d']);
    expect(movePin(p, p.pins, 1, 1)).toBe(p);
    expect(movePin(p, p.pins, 0, 9)).toBe(p);
  });

  it('a pin on a page the person cannot see now keeps its pin, and the drag still lands right', () => {
    // '/x' is pinned but not in this menu (a group they lost, a page switched off)
    const p = { pins: ['/a', '/x', '/b', '/c'], colors: {} };
    const shown = ['/a', '/b', '/c'];
    expect(movePin(p, shown, 2, 0).pins).toEqual(['/c', '/a', '/b', '/x']);
  });

  it('Move up and Move down are the same move, and stop at the ends', () => {
    const p = { pins: ['/a', '/b', '/c'], colors: {} };
    expect(nudgePin(p, p.pins, '/b', -1).pins).toEqual(['/b', '/a', '/c']);
    expect(nudgePin(p, p.pins, '/b', 1).pins).toEqual(['/a', '/c', '/b']);
    expect(nudgePin(p, p.pins, '/a', -1)).toBe(p);
    expect(nudgePin(p, p.pins, '/c', 1)).toBe(p);
  });
});

describe('page colours', () => {
  it('gives a page a colour, and Default takes it away', () => {
    let p = setPageColor(NO_MENU_PREFS, '/visits', 'green');
    expect(pageColor(p, '/visits', 'light')).toBe('#2E7D32');
    expect(pageColor(p, '/visits', 'dark')).toBe('#A5D6A7');
    expect(pageColor(p, '/deals', 'light')).toBeUndefined();
    p = setPageColor(p, '/visits', null);
    expect(p.colors).toEqual({});
  });

  it('every colour reads on the menu: at least 4.5:1 on white in light mode and on #121212 in dark mode', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    for (const c of MENU_COLORS) {
      expect(ratio(c.light, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
      expect(ratio(c.dark, '#121212')).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('what is kept', () => {
  it('is kept per login, so two people on one computer do not share a menu', () => {
    expect(menuPrefsKey('u1')).not.toBe(menuPrefsKey('u2'));
  });

  it('a damaged or tampered value is read safely: odd paths, repeats and unknown colours are dropped', () => {
    expect(parseMenuPrefs(null)).toEqual(NO_MENU_PREFS);
    expect(parseMenuPrefs('not json')).toEqual(NO_MENU_PREFS);
    expect(parseMenuPrefs(JSON.stringify({
      pins: ['/a', '/a', 'javascript:alert(1)', 7, '/b'],
      colors: { '/a': 'green', '/b': 'url(x)', 'https://x': 'red' },
    }))).toEqual({ pins: ['/a', '/b'], colors: { '/a': 'green' } });
  });
});

describe('the menu draws them', () => {
  it('Pinned sits above every group and steps aside while the menu is searched', () => {
    const pinned = LAYOUT.indexOf('<PinnedGroup entries={pinnedPages}');
    expect(pinned).toBeGreaterThan(-1);
    expect(LAYOUT.lastIndexOf('{menuHits === null && (', pinned)).toBeGreaterThan(LAYOUT.indexOf('{/* Nav */}'));
    expect(pinned).toBeLessThan(LAYOUT.indexOf('managerGroups.filter((g) => (g as { visible?: boolean }).visible !== false).map((g) => {'));
  });

  it('a pin shows only a page the menu would show anyway (its group, adminOnly and hidden rules)', () => {
    expect(LAYOUT).toMatch(/const menuPages: NavEntry\[\] = isManager\s+\? managerGroups\.filter\(\(g\) => \(g as \{ visible\?: boolean \}\)\.visible !== false\)\s+\.flatMap\(\(g\) => g\.items\.filter\(\(it\) => \(!\(it as \{ adminOnly\?: boolean \}\)\.adminOnly \|\| isAdmin\)\s+&& !\(it as \{ hidden\?: boolean \}\)\.hidden\) as NavEntry\[\]\)\s+: visibleNavItems;/);
    // + Add in the phone's page bar goes by the same list
    expect(LAYOUT).toContain('const menuPaths = pathsOf(menuPages);');
    expect(LAYOUT).toContain('.map((to) => menuPages.find((p) => p.to === to))');
  });

  it('every page row has its options button, beside the link and not inside it', () => {
    const row = LAYOUT.slice(LAYOUT.indexOf('const renderNavItem'), LAYOUT.indexOf('const drawer = ('));
    expect(row).toContain('<Box key={n.to} sx={NAV_ROW_SX}>');
    expect(row.indexOf('</ListItemButton>')).toBeLessThan(row.indexOf('<NavMoreButton'));
    expect(row).toContain("color: tint ?? (active ? 'primary.main' : 'text.secondary')");
    expect(PINS).toContain("'@media (hover: none)'");
    expect(PINS).toContain('e.preventDefault(); e.stopPropagation(); onOpen(e.currentTarget);');
  });

  it('the options are pin or unpin, move up and down for pinned pages, and the colours', () => {
    for (const s of ['Pin to top', 'Unpin', 'Move up', 'Move down', 'Text colour', 'aria-label="Default colour"']) expect(PINS).toContain(s);
    expect(PINS).toContain('<Droppable droppableId="menu-pinned-pages">');
    expect(LAYOUT).toContain('onMove={(from, to) => updateMenuPrefs((p) => movePin(p, pinnedPaths, from, to))}');
  });

  it('the drag library finds its pages under StrictMode, and the options stay on a phone screen', () => {
    // the DragDropContext is there from the first frame; only the Droppable waits one frame
    expect(PINS.indexOf('<DragDropContext onDragEnd={onDragEnd}>')).toBeLessThan(PINS.indexOf('{!ready ?'));
    // beside the menu on a computer; under the "⋮" and inside the screen on a phone
    expect(PINS).toContain("const beside = useMediaQuery((t: Theme) => t.breakpoints.up('md'));");
    expect(PINS).toContain("maxWidth: 'calc(100vw - 32px)'");
    // solid, so the page names under it do not read through
    expect(PINS).toContain("paper: { sx: { bgcolor: 'background.paper'");
  });

  it('the browser\'s own right-click and long-press stay ("Open in new tab")', () => {
    expect(LAYOUT).not.toMatch(/onContextMenu/);
    expect(PINS).not.toMatch(/onContextMenu/);
  });
});
