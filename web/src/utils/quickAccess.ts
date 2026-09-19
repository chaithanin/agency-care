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
// Role-aware defaults: the router splits routes by role (App.tsx isManager = activeRole !== 'sales'),
// so a shortcut must point at a route that exists for the caller's role or it dead-ends on the "*" catch-all.
export function getShortcuts(isManager = true): Shortcut[] {
  try { const raw = localStorage.getItem(SHORTCUT_KEY); if (raw) return JSON.parse(raw); } catch { /* ignore */ }
  return isManager ? MANAGER_SHORTCUTS : SALES_SHORTCUTS;
}
export function setShortcuts(list: Shortcut[]) {
  try { localStorage.setItem(SHORTCUT_KEY, JSON.stringify(list)); } catch { /* ignore */ }
  window.dispatchEvent(new Event('ac-quickaccess-change'));
}
// Manager Home ribbon. All links resolve in the manager route table.
export const MANAGER_SHORTCUTS: Shortcut[] = [
  { label: 'All Leads', link: '/customers', icon: '📋' },                       // Lead Registration
  { label: 'Routine Visits & Calls', link: '/plans', icon: '🚶' },              // Activity Plan · Routine Visits, Calls & Text tab
  { label: 'Office Visits Report', link: '/office-visits', icon: '📄' },        // Activity Plan · Office Visits tab
  { label: 'Leads', link: '/deals', icon: '📊' },                                // the lead funnel board (renamed in Phase 5; the path is unchanged)
  { label: 'CRM360', link: '/reports?section=crm360', icon: '📈' },             // CRM 360°
];
// Sales Home ribbon — a sales-appropriate set (sales have no /plans or /reports route).
export const SALES_SHORTCUTS: Shortcut[] = [
  { label: 'My Day', link: '/my-day', icon: '☀️' },
  { label: 'Leads', link: '/deals', icon: '📊' },
  { label: 'Agency Matrix', link: '/agency-matrix', icon: '🗓️' },
  { label: 'Appointment', link: '/appointments?view=list', icon: '📆' },
];
