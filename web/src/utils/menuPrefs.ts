/**
 * The left menu as each person arranges it (owner, 2026-12-28: "add option to pin page, and to
 * unpin… we can pin as much as pages we want, it will show on the top of the menu and we can drag
 * the order of them… or we can change the color of the page text here in the menu").
 *
 * Two things per person, kept in this browser (localStorage), like the Home shortcuts and the table
 * columns: the pages they pinned, in their order, and a text colour for any page. Keyed by the page's
 * menu path (`to`), so a page listed under two headings is pinned and coloured once.
 *
 * Everything here is pure; the hook that reads and writes it is `hooks/useMenuPrefs.ts`.
 */

export interface MenuPrefs {
  /** Menu paths, in the order they show under Pinned. As many as the person likes. */
  pins: string[];
  /** Menu path -> a colour key from MENU_COLORS. A page without one keeps the menu's own colour. */
  colors: Record<string, MenuColorKey>;
}

export const NO_MENU_PREFS: MenuPrefs = { pins: [], colors: {} };

/** Where one person's menu is kept, per login, so two people on one computer do not share it. */
export const menuPrefsKey = (userId: string) => `ac_menu_v1:${userId}`;

/**
 * The colours a page's text may take. Each has a shade for the light menu and one for the dark menu,
 * both readable on the menu's background (at least 4.5:1), so a coloured page never becomes hard to read.
 */
export const MENU_COLORS = [
  { key: 'blue', name: 'Blue', light: '#1565C0', dark: '#90CAF9' },
  { key: 'green', name: 'Green', light: '#2E7D32', dark: '#A5D6A7' },
  { key: 'teal', name: 'Teal', light: '#00695C', dark: '#80CBC4' },
  { key: 'orange', name: 'Orange', light: '#C2410C', dark: '#FDBA74' },
  { key: 'red', name: 'Red', light: '#C62828', dark: '#EF9A9A' },
  { key: 'pink', name: 'Pink', light: '#AD1457', dark: '#F48FB1' },
  { key: 'purple', name: 'Purple', light: '#6A1B9A', dark: '#CE93D8' },
] as const;

export type MenuColorKey = (typeof MENU_COLORS)[number]['key'];

const COLOR_KEYS = new Set<string>(MENU_COLORS.map((c) => c.key));
/** More than anybody pins; only a guard against a damaged value filling the menu. */
const MAX_PINS = 200;

const isPath = (v: unknown): v is string => typeof v === 'string' && v.startsWith('/') && v.length < 300;

/** What was stored, made safe: unknown colours, odd paths and repeats are dropped, never trusted. */
export function parseMenuPrefs(raw: string | null | undefined): MenuPrefs {
  if (!raw) return NO_MENU_PREFS;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return NO_MENU_PREFS; }
  if (!v || typeof v !== 'object') return NO_MENU_PREFS;
  const o = v as { pins?: unknown; colors?: unknown };
  const pins = Array.isArray(o.pins) ? [...new Set(o.pins.filter(isPath))].slice(0, MAX_PINS) : [];
  const colors: Record<string, MenuColorKey> = {};
  if (o.colors && typeof o.colors === 'object') {
    for (const [to, c] of Object.entries(o.colors as Record<string, unknown>)) {
      if (isPath(to) && typeof c === 'string' && COLOR_KEYS.has(c)) colors[to] = c as MenuColorKey;
    }
  }
  return { pins, colors };
}

export const isPinned = (p: MenuPrefs, to: string) => p.pins.includes(to);

/** Pinned pages go to the bottom of Pinned, so the order already made is not disturbed. */
export function pinPage(p: MenuPrefs, to: string): MenuPrefs {
  if (p.pins.includes(to) || p.pins.length >= MAX_PINS) return p;
  return { ...p, pins: [...p.pins, to] };
}

export function unpinPage(p: MenuPrefs, to: string): MenuPrefs {
  return p.pins.includes(to) ? { ...p, pins: p.pins.filter((x) => x !== to) } : p;
}

/**
 * A dragged page dropped at another place. `from` and `to` are positions in the list as shown, which
 * leaves out pins whose page is not in this person's menu (a page they lost access to keeps its pin,
 * for when it comes back); `shown` is that list, so the move lands where it was dropped.
 */
export function movePin(p: MenuPrefs, shown: string[], from: number, to: number): MenuPrefs {
  if (from === to || from < 0 || to < 0 || from >= shown.length || to >= shown.length) return p;
  const order = [...shown];
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved);
  // the pins not shown stay after the ones shown, in their own order
  const rest = p.pins.filter((x) => !shown.includes(x));
  return { ...p, pins: [...order, ...rest] };
}

/** "Move up" / "Move down" in the page's menu: the same move as a drag, for keyboard and touch. */
export function nudgePin(p: MenuPrefs, shown: string[], page: string, by: -1 | 1): MenuPrefs {
  const at = shown.indexOf(page);
  return at < 0 ? p : movePin(p, shown, at, at + by);
}

/** A colour for the page's text, or `null` to give it back the menu's own colour. */
export function setPageColor(p: MenuPrefs, to: string, color: MenuColorKey | null): MenuPrefs {
  const colors = { ...p.colors };
  if (color && COLOR_KEYS.has(color)) colors[to] = color;
  else delete colors[to];
  return { ...p, colors };
}

/** The shade to draw a page's text in, for this menu's light or dark look; `undefined` for none. */
export function pageColor(p: MenuPrefs, to: string, mode: 'light' | 'dark'): string | undefined {
  const c = MENU_COLORS.find((x) => x.key === p.colors[to]);
  return c ? c[mode] : undefined;
}
