/**
 * The review step of "Add Plans for Multiple Agencies" (owner, 2026-11-17).
 *
 * The server lays the chosen agencies out over days (`POST /visits/plans/bulk/preview`); these
 * turn that layout into rows a person can edit — each agency's category and content — and back
 * into what the create accepts. Imports nothing from React so the rules can be tested directly.
 */

import { CALL_TEXT_TEMPLATE, type CallOrText } from '../utils/callOrText';

export interface SpreadLayout {
  days: { day: string; agencyIds: string[] }[];
  skipped: { day: string; reason: 'weekend' | 'day_off' }[];
  total: number;
  /** False when the server could not read the seller's days off — the save still re-checks. */
  offDaysKnown?: boolean;
  alreadyPlanned?: { agencyId: string; day: string }[];
}

export interface SpreadRow {
  agencyId: string;
  day: string;
  /** '' = leave the category unset, which is what a plan made the old way has. */
  category: string;
  /** The content of the plan, as written. */
  note: string;
  /**
   * Call or text, for a Call / Text row (owner, 2026-11-30: "need to choose only one"). '' = not
   * chosen yet; a Call / Text row cannot be created like that (see `rowsMissingCallOrText`).
   * Ignored on any other category.
   */
  callOrText: CallOrText | '';
  /** This seller already has a plan for this agency on this day. */
  duplicate: boolean;
}

export const PLAN_CATEGORY_OPTIONS = [
  { value: 'routine_visit', label: 'Visit Agency' },
  { value: 'call_appointment', label: 'Call / Text' },
] as const;

/**
 * One editable row per agency, in the order the layout gave them.
 *
 * Every row starts from the defaults typed above the list, so "the same content for all of them"
 * is one field and "this one is different" is one edit — rather than either typing it eleven
 * times or not being able to vary it at all.
 */
export function layoutToRows(layout: SpreadLayout, defaults: { category?: string; note?: string; callOrText?: CallOrText | '' }): SpreadRow[] {
  const dup = new Set((layout.alreadyPlanned ?? []).map((x) => `${x.agencyId}|${x.day}`));
  return layout.days.flatMap((d) => d.agencyIds.map((agencyId) => ({
    agencyId,
    day: d.day,
    category: defaults.category ?? '',
    note: defaults.note ?? '',
    callOrText: defaults.callOrText ?? '',
    duplicate: dup.has(`${agencyId}|${d.day}`),
  })));
}

/**
 * What the create is sent. Blank category and blank content are left out, not sent as ''.
 * The call-or-text choice goes only with a Call / Text row - the server refuses it on any other.
 */
export function rowsToItems(rows: SpreadRow[]): { agencyId: string; planDate: string; workflowTemplate?: string; note?: string; plannedCommunicationType?: CallOrText }[] {
  return rows.map((r) => ({
    agencyId: r.agencyId,
    planDate: r.day,
    ...(r.category ? { workflowTemplate: r.category } : {}),
    ...(r.note.trim() ? { note: r.note.trim() } : {}),
    ...(r.category === CALL_TEXT_TEMPLATE && r.callOrText ? { plannedCommunicationType: r.callOrText } : {}),
  }));
}

/** Call / Text rows that would be created without saying call or text. Create stays off while any exist. */
export function rowsMissingCallOrText(rows: SpreadRow[]): SpreadRow[] {
  return rows.filter((r) => !r.duplicate && r.category === CALL_TEXT_TEMPLATE && !r.callOrText);
}

/** The rows grouped back into days, for showing "Tue 18 Nov — 3 agencies". Order preserved. */
export function rowsByDay(rows: SpreadRow[]): { day: string; rows: SpreadRow[] }[] {
  const out: { day: string; rows: SpreadRow[] }[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last.day === r.day) last.rows.push(r);
    else out.push({ day: r.day, rows: [r] });
  }
  return out;
}

/**
 * How many agencies per day the layout is asked for.
 *
 * Blank means "all of them on the first day" — what this dialog has always done — so it becomes
 * the number selected rather than a guess at a sensible default. Anything that is not a whole
 * number of 1 or more is null, and the caller says so instead of sending it.
 */
export function perDayFor(input: string, selected: number): number | null {
  const s = input.trim();
  if (!s) return selected > 0 ? selected : null;
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 ? n : null;
}
