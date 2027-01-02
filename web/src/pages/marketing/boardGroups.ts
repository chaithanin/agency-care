/**
 * The Board's day boxes (owner, 2027-01-02: "All story in box per day and you can upload in 1 time
 * all of them for all projects, make it easy view, and then other categories as well. Now everything
 * comes together, it's not so easy to see").
 *
 * In each column, the cards of one category on one day - the 11 project Stories of 3 Jan - are ONE
 * box: the day, the category, and one line per project, with one "Upload for all" and one "Move all
 * to…". A card alone on its day and category stays a card. No React here.
 */
import { OUR_PROJECTS, projectKey } from './contentProjects';
import { dropOutcome, type ContentItem, type MoveAsk, type PlannedDay, type Status } from './contentPlanner';

type Groupable = Pick<ContentItem, 'id' | 'publishDay' | 'publishTime' | 'category' | 'categoryName' | 'project'> &
  Partial<Pick<ContentItem, 'categoryColor' | 'categoryInk'>>;

export interface BoardGroup<T> {
  key: string;
  day: string | null;
  /** The time they go out, when they all share one. */
  time: string | null;
  category: string;
  categoryName: string;
  color: string | null;
  ink: string | null;
  items: T[];
}
export type BoardEntry<T> = { kind: 'item'; item: T } | { kind: 'group'; group: BoardGroup<T> };

/** A box's id on the board, beside the cards' own ids. */
export const GROUP_PREFIX = 'day:';
export const groupDragId = (key: string) => `${GROUP_PREFIX}${key}`;
export const groupKeyOfDrag = (id: string): string | null => (id.startsWith(GROUP_PREFIX) ? id.slice(GROUP_PREFIX.length) : null);

const projectRank = (p: string | null | undefined): number => {
  const i = OUR_PROJECTS.findIndex((x) => projectKey(x) === projectKey(p));
  return i === -1 ? OUR_PROJECTS.length : i;
};

/** The projects in the company's own order (the plan's), then any other A to Z, then the cards with none. */
export function byProject<T extends Pick<ContentItem, 'project' | 'title'>>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => projectRank(a.project) - projectRank(b.project)
    || (a.project ?? '\uffff').localeCompare(b.project ?? '\uffff') || a.title.localeCompare(b.title));
}

/**
 * A column's cards as the board draws them: every `min` or more cards of one category on one day
 * become one box, where the first of them stood; the rest stay cards, in their order.
 */
export function boardEntries<T extends Groupable & Pick<ContentItem, 'title'>>(list: readonly T[], min = 2): BoardEntry<T>[] {
  const keyOf = (it: T) => `${it.publishDay ?? 'none'}|${it.category}`;
  const count = new Map<string, T[]>();
  for (const it of list) count.set(keyOf(it), [...(count.get(keyOf(it)) ?? []), it]);
  const out: BoardEntry<T>[] = [];
  const placed = new Set<string>();
  for (const it of list) {
    const key = keyOf(it);
    const same = count.get(key)!;
    if (same.length < min) { out.push({ kind: 'item', item: it }); continue; }
    if (placed.has(key)) continue;
    placed.add(key);
    const times = [...new Set(same.map((x) => x.publishTime ?? ''))];
    out.push({
      kind: 'group',
      group: {
        key, day: it.publishDay, time: times.length === 1 && times[0] ? times[0] : null,
        category: it.category, categoryName: it.categoryName, color: it.categoryColor ?? null, ink: it.categoryInk ?? null,
        items: byProject(same),
      },
    });
  }
  return out;
}

// ── one upload for every project ─────────────────────────────────────────────────────────────

/** Letters and digits only, lower case: "LOVE IT_Story-3Jan.jpg" → "loveitstory3janjpg". */
const squash = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Which project's card each picked file is for, read from its name ("Lumina story.jpg" → LUMINA
 * Luxury Pool Villa). A word of a project's name counts for more the fewer projects have it, so
 * "City Garden Tower" wins over the other City Gardens on "tower". A name that matches no project,
 * or two equally, is left for the person to choose (null).
 */
export function matchFiles<C extends { id: string; project: string | null }>(names: readonly string[], cards: readonly C[]): (string | null)[] {
  const words = cards.map((c) => [...new Set(String(c.project ?? '').split(/[^\p{L}\p{N}]+/u).map(squash).filter((w) => w.length >= 3))]);
  const shared = new Map<string, number>();
  for (const ws of words) for (const w of ws) shared.set(w, (shared.get(w) ?? 0) + 1);
  return names.map((name) => {
    const flat = squash(name.replace(/\.[a-z0-9]+$/i, ''));
    let best: string | null = null;
    let bestScore = 0;
    let tie = false;
    cards.forEach((c, i) => {
      const score = words[i].reduce((n, w) => n + (flat.includes(w) ? 1 / (shared.get(w) ?? 1) : 0), 0);
      if (score > bestScore + 1e-9) { best = c.id; bestScore = score; tie = false; } else if (score > 0 && Math.abs(score - bestScore) < 1e-9) tie = true;
    });
    return bestScore > 0 && !tie ? best : null;
  });
}

/** A card whose files may still change: not out and not cancelled, as the item window allows (ContentItemDialog `locked`). */
export const takesFiles = (it: Pick<ContentItem, 'status'>) => it.status !== 'published' && it.status !== 'cancelled';

// ── one move for the whole box ───────────────────────────────────────────────────────────────

export const PUBLISH_ONE_BY_ONE = 'Publish it from its own card: each one needs its own links';

/**
 * What moving every card of a box to `to` does: the cards that go, what the move asks once for all of
 * them (a note, a confirmation, the reason for being late), and the cards that cannot go and why. A
 * publish asks each card for its own links, so those are left to be done one by one.
 */
export function boxMove<T extends Pick<ContentItem, 'id' | 'status' | 'moves'>>(items: readonly T[], to: Status): {
  go: T[]; asks: { note: boolean; confirm: boolean; late: number; due: string | null }; skipped: { item: T; why: string }[];
} {
  const go: T[] = [];
  const skipped: { item: T; why: string }[] = [];
  const asks = { note: false, confirm: false, late: 0, due: null as string | null };
  for (const it of items) {
    if (it.status === to) continue;
    const o = dropOutcome(it, to);
    if (!o) continue;
    if ('refused' in o) { skipped.push({ item: it, why: o.refused }); continue; }
    const a: MoveAsk = o.asks;
    if (a === 'url') { skipped.push({ item: it, why: PUBLISH_ONE_BY_ONE }); continue; }
    if (a === 'note') asks.note = true;
    if (a === 'confirm') asks.confirm = true;
    if (o.late > asks.late) { asks.late = o.late; asks.due = o.due; }
    go.push(it);
  }
  return { go, asks, skipped };
}

/** "9 of 11 moved · 2 stay: …" after a box move. */
export function boxMoveWords(moved: number, of: number, skipped: readonly { why: string }[], failed: number): string {
  const whys = [...new Set(skipped.map((s) => s.why))];
  return [
    `${moved} of ${of} moved`,
    skipped.length ? `${skipped.length} stay${skipped.length === 1 ? 's' : ''}: ${whys.join('; ')}` : null,
    failed ? `${failed} could not be saved` : null,
  ].filter(Boolean).join(' · ');
}

/**
 * What one colour bar of a Calendar day counts (owner, 2027-01-02: a bar pressed must open "its
 * correct place"): that day's cards of that category, cancelled left out as the bar leaves them out,
 * in the company's project order, and the repeat plans' days of it whose cards are not made yet.
 * `category` is the bar's: '' for the cards with none.
 */
export function barCards<T extends Pick<ContentItem, 'publishDay' | 'category' | 'status' | 'project' | 'title'>>(
  items: readonly T[], planned: readonly PlannedDay[], day: string, category: string,
): { cards: T[]; plans: PlannedDay[] } {
  return {
    cards: byProject(items.filter((it) => it.publishDay === day && (it.category || '') === category && it.status !== 'cancelled')),
    plans: planned.filter((d) => d.day === day && (d.category || '') === category),
  };
}
