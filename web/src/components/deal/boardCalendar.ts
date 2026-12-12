/**
 * The pipeline board's Calendar view - the parts a test can reach without a browser (owner,
 * 2026-12-09, 57.jpg: "Calendar view in the Online Pipeline: customer plans, follow-ups and
 * activities"). The items come dated, by Bangkok day, from the server: api/src/deals/deal-calendar.rules.ts.
 */

/** The board's views. The one chosen is kept in the address (`?view=`) and remembered on this device. */
export const BOARD_VIEWS = ['kanban', 'list', 'calendar'] as const;
export type BoardView = (typeof BOARD_VIEWS)[number];

/** The view a value names, or null when it names none (an old link, a typo, nothing at all). */
export function boardViewOf(v: string | null | undefined): BoardView | null {
  return (BOARD_VIEWS as readonly string[]).includes(v ?? '') ? (v as BoardView) : null;
}

export const CALENDAR_KINDS = ['plan', 'follow_up', 'activity'] as const;
export type CalendarKind = (typeof CALENDAR_KINDS)[number];

export const KIND_LABEL: Record<CalendarKind, string> = { plan: 'Plans', follow_up: 'Follow-ups', activity: 'Activities' };
/** One colour per kind; an overdue item is red whatever its kind. */
export const KIND_COLOR: Record<CalendarKind, 'info' | 'warning' | 'success'> = { plan: 'info', follow_up: 'warning', activity: 'success' };

export interface PipelineCalendarItem {
  id: string;
  kind: CalendarKind;
  /** What it is: 'Appointment', 'Next plan', 'Follow-up', 'Task', 'Report' ... */
  label: string;
  title: string;
  /** YYYY-MM-DD, Bangkok. */
  day: string;
  /** HH:mm, Bangkok. */
  time: string | null;
  at: string | null;
  dealId: string;
  customerName: string;
  who: { userId: string | null; name: string } | null;
  overdue: boolean;
  status: string | null;
}

export interface PipelineCalendarData {
  month: string;
  today: string;
  items: PipelineCalendarItem[];
  counts: Record<CalendarKind, number>;
  /** How many deals of the board the month covers. */
  deals: number;
  /** The board's own cap was hit; the board says so above it. */
  truncated: boolean;
  cap: number;
  /** More happened in the month than the calendar shows. */
  cut: boolean;
  /** Sources that could not be read. */
  missing: string[];
}

/** The month in the address, or `fallback` (this month) when it names none. */
export function calendarMonthOf(raw: string | null | undefined, fallback: string): string {
  return /^20\d\d-(0[1-9]|1[0-2])$/.test(raw ?? '') ? raw! : fallback;
}

/** The items of the kinds switched on, in the server's order. */
export function shownItems(items: readonly PipelineCalendarItem[], on: ReadonlySet<CalendarKind>): PipelineCalendarItem[] {
  return items.filter((i) => on.has(i.kind));
}

/** The days of the month that have something, in order, each with its items: the list a phone shows. */
export function daysWithItems(items: readonly PipelineCalendarItem[], month: string): { day: string; items: PipelineCalendarItem[] }[] {
  const byDay = new Map<string, PipelineCalendarItem[]>();
  for (const i of items) {
    if (!i.day.startsWith(`${month}-`)) continue;
    byDay.set(i.day, [...(byDay.get(i.day) ?? []), i]);
  }
  return [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => ({ day, items: list }));
}

export const itemColor = (i: Pick<PipelineCalendarItem, 'kind' | 'overdue'>) => (i.overdue ? 'error' as const : KIND_COLOR[i.kind]);

/** The line about an item: what it is, its time, its state and whose it is. */
export function itemSummary(i: PipelineCalendarItem): string {
  return [`${i.label}: ${i.title}`, i.time, i.overdue ? 'Overdue' : i.status, i.who?.name].filter(Boolean).join(' · ');
}
