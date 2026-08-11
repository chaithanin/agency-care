// Shared store for Favorites (#6), Recently opened (#7) and pinned Dashboard shortcuts (#8).
// Everything is per-browser via localStorage — no backend needed.

export interface QuickItem {
  type: string;      // customer | deal | agency | project | user | page
  id: string;        // stable id (or the route for pages)
  title: string;
  subtitle?: string;
  link: string;
}

const FAV_KEY = 'ac_fav_v1';
const RECENT_KEY = 'ac_recent_v1';        // shared with CommandPalette
const SHORTCUT_KEY = 'ac_shortcuts_v1';

function read(key: string): QuickItem[] {
  try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; }
}
function write(key: string, items: QuickItem[]) {
  try { localStorage.setItem(key, JSON.stringify(items)); } catch { /* ignore */ }
  window.dispatchEvent(new Event('ac-quickaccess-change'));
}

// ── Favorites ──
export function getFavorites(): QuickItem[] { return read(FAV_KEY); }
export function isFavorite(type: string, id: string): boolean {
  return read(FAV_KEY).some((f) => f.type === type && f.id === id);
}
/** Toggle and return the new favorited state. */
export function toggleFavorite(item: QuickItem): boolean {
  const cur = read(FAV_KEY);
  const exists = cur.some((f) => f.type === item.type && f.id === item.id);
  write(FAV_KEY, exists ? cur.filter((f) => !(f.type === item.type && f.id === item.id)) : [item, ...cur].slice(0, 30));
  return !exists;
}

// ── Recently opened ──
export function getRecent(): QuickItem[] { return read(RECENT_KEY); }
export function pushRecent(item: QuickItem) {
  const cur = read(RECENT_KEY);
  write(RECENT_KEY, [item, ...cur.filter((r) => !(r.type === item.type && r.id === item.id))].slice(0, 12));
}

// ── Pinned Dashboard shortcuts ──
export interface Shortcut { label: string; link: string; icon?: string }
export function getShortcuts(): Shortcut[] {
  try { const raw = localStorage.getItem(SHORTCUT_KEY); return raw ? JSON.parse(raw) : DEFAULT_SHORTCUTS; } catch { return DEFAULT_SHORTCUTS; }
}
export function setShortcuts(list: Shortcut[]) {
  try { localStorage.setItem(SHORTCUT_KEY, JSON.stringify(list)); } catch { /* ignore */ }
  window.dispatchEvent(new Event('ac-quickaccess-change'));
}
export const DEFAULT_SHORTCUTS: Shortcut[] = [
  { label: 'My Customers', link: '/customers', icon: '👥' },
  { label: "Today's Tasks", link: '/tasks', icon: '✅' },
  { label: "Today's Visits", link: '/my-visits', icon: '📍' },
  { label: 'Lead Status', link: '/deals', icon: '📊' },
  { label: 'Reports', link: '/reports', icon: '📈' },
];
