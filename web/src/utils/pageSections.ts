/**
 * Pages in the search box (owner, 2026-12-30, a phone screenshot: "Agency Report" typed in the search
 * box said "No results."). The box searched records only; it now also finds the pages of the person's
 * own menu, and the parts of a page that people ask for by their own name - "Agency Report" is a part
 * of Agencies › Scores, not a menu entry.
 *
 * The server's copy of PAGE_SECTIONS is in api/src/search-agent/search-agent.rules.ts (the agent finds
 * pages with it); api/test/search-agent/pages.spec.ts holds the two together. No React here.
 */

export interface PageSection {
  label: string;
  /** Where it opens: the page with that part chosen. */
  to: string;
  /** The page it is a part of: offered only to a person whose menu has that page. */
  parent: string;
  /** Managers and admins only, as the page shows that part (ADMIN_ROLES: manager, super_admin, admin). */
  managersOnly?: boolean;
  /** Other words people use for it. */
  words?: string;
}

export const PAGE_SECTIONS: readonly PageSection[] = [
  { label: 'Agency Report', to: '/agencies?section=scores&scoreView=report', parent: '/agencies', managersOnly: true, words: 'top performers units sold sales value' },
  { label: 'Score Ranking', to: '/agencies?section=scores&scoreView=ranking', parent: '/agencies', managersOnly: true, words: 'most visited agency score' },
  { label: 'Score List', to: '/agencies?section=scores&scoreView=list', parent: '/agencies', managersOnly: true, words: 'agency score grade' },
  { label: 'Focus List', to: '/agencies?section=focus', parent: '/agencies' },
  { label: 'New Acquisition', to: '/agencies?section=acquisition', parent: '/agencies', words: 'new agencies onboarding board' },
  { label: 'Agency Performance', to: '/agencies?section=performance', parent: '/agencies', words: 'customers brought by year' },
  { label: 'Agency Sales', to: '/agencies?section=sales', parent: '/agencies', managersOnly: true, words: 'mango sales report' },
  { label: 'Mango Commission', to: '/agencies?section=commission', parent: '/agencies', managersOnly: true },
  { label: 'On Hold', to: '/bookings/holding', parent: '/bookings', words: 'holding units held reservation' },
  { label: 'Sold', to: '/bookings/sold', parent: '/bookings', words: 'sold deals won units sold' },
  { label: 'Your Performance This Week', to: '/home', parent: '/home', words: 'my figures my week' },
];

/** A page of the person's menu, as Layout draws it. */
export interface MenuPage { to: string; label: string; group: string }

export interface PageHit { to: string; label: string; where: string }

/** "agencies" finds "Agency", "visit" finds "Visits": a word and its plural are one word here. */
const stem = (w: string) => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const stems = (s: string) => s.toLowerCase().replace(/[a-z]+/g, stem);
const wordsOf = (q: string) => stems(q).split(/[^a-z0-9/&]+/).filter((w) => w.length > 1);

/**
 * The pages for what was typed, best first: the menu's own pages, and the parts of those pages. Only
 * the person's own menu is searched, so the box never offers a page they cannot open.
 */
export function searchPages(menu: readonly MenuPage[], query: string, managerUp: boolean, limit = 5): PageHit[] {
  const ws = wordsOf(query);
  if (!ws.length) return [];
  const phrase = ws.join(' ');
  const has = new Set(menu.map((m) => m.to.split('?')[0]));
  const scored: { hit: PageHit; score: number }[] = [];
  const consider = (label: string, to: string, where: string, extra: string, boost: number) => {
    const l = stems(label);
    const hay = `${l} ${stems(to)} ${stems(where)} ${stems(extra)}`;
    let score = 0;
    if (l === phrase) score = 100;
    else if (ws.every((w) => l.includes(w))) score = 70 + (l.startsWith(ws[0]) ? 10 : 0);
    else if (ws.every((w) => hay.includes(w))) score = 40;
    if (score) scored.push({ hit: { to, label, where }, score: score + boost });
  };
  for (const s of PAGE_SECTIONS) {
    if (!has.has(s.parent) || (s.managersOnly && !managerUp)) continue;
    const parent = menu.find((m) => m.to.split('?')[0] === s.parent);
    consider(s.label, s.to, parent?.label ?? '', s.words ?? '', 5);
  }
  for (const m of menu) consider(m.label, m.to, m.group, '', 0);
  const seen = new Set<string>();
  return scored.sort((a, b) => b.score - a.score)
    .filter(({ hit }) => (seen.has(hit.to) ? false : (seen.add(hit.to), true)))
    .slice(0, limit).map((s) => s.hit);
}

/**
 * Does this read as a question for the agent rather than a name to look up? A question mark, a
 * question word, Thai, or a sentence of four words or more.
 */
export function looksLikeQuestion(q: string): boolean {
  const t = q.trim();
  if (!t) return false;
  if (/[?]/.test(t) || /[\u0E00-\u0E7F]/.test(t)) return true;
  if (/^(how|what|which|who|where|when|why|show|find|list|open|add|create|make|remind|update|mark|give|tell|can|do|does|is|are)\b/i.test(t)) return true;
  return t.split(/\s+/).length >= 4;
}
