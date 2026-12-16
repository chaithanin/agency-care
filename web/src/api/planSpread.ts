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

/**
 * Rows without a category. The server refuses a plan without one (owner, 2026-12-15: "category must be
 * required"), every row of the request included, so Create stays off while any exist.
 */
export function rowsMissingCategory(rows: SpreadRow[]): SpreadRow[] {
  return rows.filter((r) => !r.category);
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

// ─── Create Visit Plans on the Agencies page (owner, 2026-12-12) ─────────────────────────────

/**
 * "add option to choses the type of activities, visit agency office, or call agency , or text agency".
 * Three choices for the person, two categories underneath: a call and a text are both the Call / Text
 * category with the choice already made, so nobody is asked "call or text?" a second time.
 */
export type PlanActivity = 'visit' | 'call' | 'text';
export const PLAN_ACTIVITY_OPTIONS: readonly { value: PlanActivity; label: string }[] = [
  { value: 'visit', label: 'Visit agency office' },
  { value: 'call', label: 'Call agency' },
  { value: 'text', label: 'Text agency' },
];

/** The category and call-or-text every row of the review starts from, for an activity. */
export function activityDefaults(activity: PlanActivity): { category: string; callOrText: CallOrText | '' } {
  return activity === 'visit'
    ? { category: 'routine_visit', callOrText: '' }
    : { category: CALL_TEXT_TEMPLATE, callOrText: activity };
}

type Post = <T>(url: string, body: unknown) => Promise<{ data: T }>;

/** At most this many records per copy request (attachments.service MAX_COPY_TARGETS). */
export const COPY_BATCH = 300;

/**
 * The chosen files, on every record one request made: the plans one "Create Visit Plans" made, or
 * the promotions one bulk issue made (owner, 2026-12-15).
 *
 * Each file is sent ONCE, to the first record, and the server is asked to put the same stored file
 * on the rest (`POST /attachments/file/:id/copy`, up to COPY_BATCH at a time) - sixty plans do not
 * mean sixty uploads of one brochure. Never throws: the records exist already, so a file that did
 * not make it is named and can be attached again from the record.
 */
const why = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (e as Error)?.message ?? 'failed';

/**
 * One stored file onto many records, COPY_BATCH at a time; the records it did not reach, with why.
 * `entity` names a different kind to copy onto (a template's file onto promotions); left out, the
 * copies are of the file's own kind and the body is exactly what it always was.
 */
async function copyStoredFile(
  post: Post, fileId: string, targets: string[], entity?: 'agency_promotion',
): Promise<{ entityId: string; reason: string }[]> {
  const missed: { entityId: string; reason: string }[] = [];
  for (let i = 0; i < targets.length; i += COPY_BATCH) {
    const part = targets.slice(i, i + COPY_BATCH);
    try {
      const { data: copy } = await post<{ copied: number; failed: { entityId: string; reason: string }[] }>(
        `/attachments/file/${fileId}/copy`, entity ? { entityIds: part, entity } : { entityIds: part },
      );
      missed.push(...(copy.failed ?? []));
    } catch (e) {
      missed.push(...part.map((entityId) => ({ entityId, reason: why(e) })));
    }
  }
  return missed;
}

export async function attachFilesToMany(
  post: Post, entity: 'visit_plan' | 'agency_promotion', ids: string[], files: File[], noun = 'records',
): Promise<{ sent: number; failed: string[] }> {
  const [first, ...rest] = ids;
  if (!first || !files.length) return { sent: 0, failed: [] };
  let sent = 0;
  const failed: string[] = [];
  for (const f of files) {
    try {
      const fd = new FormData();
      fd.append('file', f);
      const { data } = await post<{ id: string }>(`/attachments/${entity}/${first}`, fd);
      const missed = await copyStoredFile(post, data.id, rest);
      if (missed.length) {
        failed.push(`${f.name} (missing from ${missed.length} of ${ids.length} ${noun}: ${missed[0].reason})`);
        continue;
      }
      sent++;
    } catch (e) {
      failed.push(`${f.name} (${why(e)})`);
    }
  }
  return { sent, failed };
}

/**
 * A promotion template's files, on every promotion made from it (owner, 2026-12-15: "Promotion
 * template. Attach files"). They are stored already, so nothing is uploaded: each is copied onto
 * the promotions by the server, COPY_BATCH at a time. Never throws - the promotions exist, so a
 * file that did not reach all of them is named and can be attached from the promotion.
 */
export async function copyTemplateFiles(
  post: Post, files: { id: string; name: string }[], promotionIds: string[],
): Promise<{ sent: number; failed: string[] }> {
  if (!files.length || !promotionIds.length) return { sent: 0, failed: [] };
  let sent = 0;
  const failed: string[] = [];
  for (const f of files) {
    const missed = await copyStoredFile(post, f.id, promotionIds, 'agency_promotion');
    if (missed.length) failed.push(`${f.name} (missing from ${missed.length} of ${promotionIds.length} promotions: ${missed[0].reason})`);
    else sent++;
  }
  return { sent, failed };
}

/** The chosen files, on every plan one "Create Visit Plans" request made. */
export function attachFilesToPlans(post: Post, planIds: string[], files: File[]): Promise<{ sent: number; failed: string[] }> {
  return attachFilesToMany(post, 'visit_plan', planIds, files, 'plans');
}
