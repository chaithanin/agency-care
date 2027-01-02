/**
 * A Calendar day as one clear list (owner, 2027-01-02, on the Calendar's colour bars: "i need to be
 * able to click individually and also in the all day view as list clear easy list to see what this
 * day plan of there is and attached file show it visual if there is attached file. So if I press on
 * the all it show me all day plan list clear simple easy ... I can click on the data and it will open
 * that item").
 *
 * The day's pieces by category, each category in its colour with how many, in the order of the bars
 * on the day; each piece one line that opens it, with its files as pictures; the repeat plans' days
 * whose cards are not made yet; the copy and design due that day at the end. No React here: a test
 * reaches it without a browser.
 */
import { byProject, takesFiles } from './boardGroups';
import { anyLate, cardMedia, categoryLook, type CardFile, type CategoryOption, type ContentItem, type PlannedDay, type Status } from './contentPlanner';

/** What a line of the day needs of an item. */
export type DayItem = Pick<ContentItem,
  'id' | 'title' | 'project' | 'category' | 'categoryName' | 'status' | 'publishDay' | 'publishTime' | 'late' | 'files' | 'canvaUrl'
> & Partial<Pick<ContentItem, 'attachments'>>;

/** A copy or design due day, as the calendar has it (its `copy` / `design` entries; the others are left out). */
export interface DueMark { itemId: string; kind: string; date: string | null | undefined; late: boolean }

/** A made card that goes out that day: its project in bold (its title when it has none), the title under it when different. */
export interface ItemRow<T> { kind: 'item'; key: string; item: T; head: string; title: string | null; time: string | null; status: Status; late: boolean }
/** A repeat plan's day whose card is not made yet: it opens its plan. */
export interface PlannedRow { kind: 'planned'; key: string; planId: string; head: string; time: string }
export type DayRow<T> = ItemRow<T> | PlannedRow;

/** One category of the day: its colour, name and how many go out, then its lines. `category` is '' for the cards with none. */
export interface DaySection<T> { category: string; name: string; color: string; ink: string; n: number; rows: DayRow<T>[] }

/** The copy or the design of an item that falls due that day, with the day it goes out. */
export interface DueRow<T> {
  key: string; item: T; what: 'copy' | 'design'; late: boolean; head: string; title: string | null;
  goesOut: string | null; category: string; color: string;
}

export interface DayPlan<T> { day: string; total: number; sections: DaySection<T>[]; due: DueRow<T>[] }

/** What goes out at no time said sorts after what has one. */
const timeKey = (t: string | null | undefined) => (t && t.trim() ? t : '\uffff');

const headOf = (it: Pick<ContentItem, 'project' | 'title'>) => {
  const project = it.project?.trim() || '';
  const title = it.title.trim();
  return { head: project || title, title: project && title && title !== project ? title : null };
};

/**
 * The colour of a category exactly as the day's bar draws it (the planner's categories; grey for
 * none), so the chip is the colour of the bar that was pressed; its name as the planner lists it,
 * else as the card says it.
 */
function lookOf(categories: Map<string, CategoryOption>, code: string, first?: DayItem) {
  const look = categoryLook(categories, code || null);
  return { ...look, name: categories.get(code)?.name || first?.categoryName || code || 'No category' };
}

/**
 * The day's plan: every piece that goes out that day, by category, cancelled left out as the bars
 * leave them out. The categories as the bars are ordered (the most first, then by category); in one,
 * the made cards by time, then in the company's project order, then the plans' days not made yet.
 * The copy and design due that day at the end, late first, then by the day each goes out.
 */
export function dayPlan<T extends DayItem>(
  items: readonly T[], planned: readonly PlannedDay[], due: readonly DueMark[], day: string, categories: Map<string, CategoryOption>,
): DayPlan<T> {
  const cards = new Map<string, T[]>();
  for (const it of items) {
    if (it.publishDay !== day || it.status === 'cancelled') continue;
    const k = it.category || '';
    cards.set(k, [...(cards.get(k) ?? []), it]);
  }
  const plans = new Map<string, PlannedDay[]>();
  for (const d of planned) {
    if (d.day !== day) continue;
    const k = d.category || '';
    plans.set(k, [...(plans.get(k) ?? []), d]);
  }
  const sections: DaySection<T>[] = [...new Set([...cards.keys(), ...plans.keys()])].map((code) => {
    const made = [...byProject(cards.get(code) ?? [])].sort((a, b) => timeKey(a.publishTime).localeCompare(timeKey(b.publishTime)));
    const notYet = [...(plans.get(code) ?? [])].sort((a, b) => timeKey(a.time).localeCompare(timeKey(b.time)) || a.title.localeCompare(b.title));
    const look = lookOf(categories, code, made[0]);
    const rows: DayRow<T>[] = [
      ...made.map((it): ItemRow<T> => ({
        kind: 'item', key: `i:${it.id}`, item: it, ...headOf(it), time: it.publishTime || null, status: it.status, late: anyLate(it),
      })),
      ...notYet.map((d, i): PlannedRow => ({ kind: 'planned', key: `x:${d.planId}:${i}`, planId: d.planId, head: d.title, time: d.time })),
    ];
    return { category: code, name: look.name, color: look.color, ink: look.ink, n: rows.length, rows };
  }).sort((a, b) => b.n - a.n || a.category.localeCompare(b.category));

  const byId = new Map(items.map((it) => [it.id, it]));
  const dueRows: DueRow<T>[] = [];
  for (const m of due) {
    if (m.date !== day || (m.kind !== 'copy' && m.kind !== 'design')) continue;
    const it = byId.get(m.itemId);
    if (!it) continue;
    const code = it.category || '';
    dueRows.push({
      key: `${m.kind}:${it.id}`, item: it, what: m.kind, late: m.late, ...headOf(it), goesOut: it.publishDay,
      category: code, color: lookOf(categories, code, it).color,
    });
  }
  dueRows.sort((a, b) => Number(b.late) - Number(a.late) || timeKey(a.goesOut).localeCompare(timeKey(b.goesOut)) || a.head.localeCompare(b.head));

  return { day, total: sections.reduce((n, s) => n + s.n, 0), sections, due: dueRows };
}

/** The chips at the top of the day: All with every piece, then one a colour with its count, as the sections. */
export function dayChips<T>(plan: DayPlan<T>): { key: string | null; label: string; n: number; color: string | null; ink: string | null }[] {
  return [
    { key: null, label: 'All', n: plan.total, color: null, ink: null },
    ...plan.sections.map((s) => ({ key: s.category, label: s.name, n: s.n, color: s.color, ink: s.ink })),
  ];
}

/** The colour chosen, when the day has it; else null: All (a colour that is gone from the day falls back to All). */
export function chosenOf<T>(plan: DayPlan<T>, only: string | null | undefined): string | null {
  return only != null && plan.sections.some((s) => s.category === only) ? only : null;
}

/** What the list shows: every section and every due line on All; that colour's alone when one is chosen. */
export function shownOf<T>(plan: DayPlan<T>, only: string | null | undefined): { sections: DaySection<T>[]; due: DueRow<T>[] } {
  const k = chosenOf(plan, only);
  if (k == null) return { sections: plan.sections, due: plan.due };
  return { sections: plan.sections.filter((s) => s.category === k), due: plan.due.filter((d) => d.category === k) };
}

/** A section's made cards, and how many of them still take files (not published, not cancelled): "Upload files for all N". */
export function uploadOf<T extends DayItem>(section: DaySection<T> | undefined): { cards: T[]; open: number } {
  const cards = (section?.rows ?? []).filter((r): r is ItemRow<T> => r.kind === 'item').map((r) => r.item);
  return { cards, open: cards.filter(takesFiles).length };
}

/** The most file places on a line; after them "+N". */
export const ROW_FILES = 4;

/**
 * A line's files, drawn (owner: "attached file show it visual"): the photos first as pictures, then
 * each video, PDF or other file as a tile saying what it is, up to four places; "+N" for the rest. A
 * card with no file says "No file yet", unless it has a Canva design, which shows the Canva mark. An
 * older server sends only how many (`files`): those are counted, not drawn.
 */
export function rowFiles(it: Pick<DayItem, 'files' | 'canvaUrl' | 'attachments'>, room = ROW_FILES): {
  tiles: CardFile[]; more: number; count: number; canva: boolean; none: boolean;
} {
  const order = cardMedia(it.attachments).order;
  const count = it.attachments ? order.length : Math.max(0, it.files || 0);
  const tiles = order.slice(0, room);
  return { tiles, more: count - tiles.length, count, canva: !count && !!it.canvaUrl, none: !count && !it.canvaUrl };
}

/** "Today", "A day gone by", or nothing for a day to come. */
export function dayWhen(day: string, today: string): 'Today' | 'A day gone by' | null {
  return day === today ? 'Today' : day < today ? 'A day gone by' : null;
}

/** "12 pieces go out · 2 due", "Nothing planned". */
export function daySummary<T>(shown: { sections: DaySection<T>[]; due: DueRow<T>[] }): string {
  const n = shown.sections.reduce((s, x) => s + x.n, 0);
  const due = shown.due.length;
  const parts = [n ? `${n} piece${n === 1 ? '' : 's'} go${n === 1 ? 'es' : ''} out` : null, due ? `${due} copy or design due` : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Nothing planned';
}
