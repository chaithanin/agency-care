/**
 * The date arithmetic behind the shared month calendar, kept apart from the drawing.
 *
 * Calendars go wrong in the arithmetic, not the markup: the lead gap before the 1st, the last days
 * of a 31-day month, a February, items that belong to a different month, items with no date at all.
 * None of that needs a browser to check, so it lives here where a test can reach it.
 */

/**
 * The only two things the grid needs from an item. Whatever else a caller carries on its rows comes
 * back out untouched, because the generic keeps the caller's own type rather than widening it.
 */
export interface GridItem {
  id: string;
  date: string | null | undefined;
}

export interface MonthGrid<T extends GridItem> {
  /** One entry per cell, left to right, Monday first. `null` is a blank pad cell. */
  cells: (string | null)[];
  /** Items that fall on each day of this month, keyed YYYY-MM-DD. */
  byDay: Map<string, T[]>;
  /** How many items carry no usable date. Counted, never silently dropped. */
  undated: number;
  /** How many items fall inside this month. */
  plotted: number;
}

/** The YYYY-MM-DD an item sits on, or '' when it has no date that can be read. */
export function dayKeyOf(date: string | null | undefined): string {
  if (!date) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(date)) return date.slice(0, 10);
  const d = new Date(date);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

/** The month `by` months away from `ym`, as YYYY-MM. */
export function shiftMonth(ym: string, by: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, (m || 1) - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function buildMonthGrid<T extends GridItem>(month: string, items: T[]): MonthGrid<T> {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, (m || 1) - 1, 1));
  const days = new Date(Date.UTC(y, m || 1, 0)).getUTCDate();

  const byDay = new Map<string, T[]>();
  let undated = 0;
  let plotted = 0;
  for (const it of items) {
    const key = dayKeyOf(it.date);
    if (!key) { undated++; continue; }
    // An item in another month is simply not this month's business; it is neither plotted nor
    // counted as undated, because it does have a date.
    if (key.slice(0, 7) !== month) continue;
    byDay.set(key, [...(byDay.get(key) ?? []), it]);
    plotted++;
  }

  // Monday first: Sunday is 0 from getUTCDay, so it becomes 6 and Monday becomes 0.
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: (string | null)[] = [...Array(lead).fill(null)];
  for (let d = 1; d <= days; d++) cells.push(`${month}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7 !== 0) cells.push(null);

  return { cells, byDay, undated, plotted };
}
