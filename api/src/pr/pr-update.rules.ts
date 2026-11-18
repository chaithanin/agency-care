/**
 * What an edit of a purchase request may write (2026-11-18).
 *
 * `update()` used to spread the whole request body into the database write. The body type is an
 * interface, which the validation pipe cannot check, so whatever was sent went through:
 *  - the edit form sends the item lines as `items: [...]`, which is not a valid write for a
 *    relation - the first edit of any PR would have failed with a 500 (production had 2 PRs and
 *    0 edits in 60 days, so nobody had hit it yet);
 *  - and anything else in the body was written too - `status: 'approved'`, `prNumber`,
 *    `approvedAt` - so whoever may edit their own draft could approve it, skipping the workflow.
 *
 * Now an edit writes the fields listed here and nothing else; status changes go through
 * `changeStatus()` as before; item lines are replaced only while the PR is still editable.
 */

export const PR_EDITABLE_FIELDS = [
  'department', 'prType', 'priority', 'title', 'description', 'note',
  'budgetTotal', 'dueDate', 'responsibleId', 'approverId',
] as const;

export type PrEditableField = (typeof PR_EDITABLE_FIELDS)[number];

/** The listed fields that were sent, and only those. `dueDate` becomes a date. */
export function prUpdateData(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of PR_EDITABLE_FIELDS) {
    if (body[k] === undefined) continue;
    out[k] = k === 'dueDate' ? (body[k] ? new Date(String(body[k])) : null) : body[k];
  }
  return out;
}

export interface PrItemInput {
  name: string; detail?: string | null; qty: unknown; unit?: string | null;
  budget?: unknown; neededBy?: string | Date | null; stockLocationId?: string | null;
}

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const day = (v: unknown) => (v ? new Date(String(v)).toISOString().slice(0, 10) : null);

/** One line as the database would hold it, for comparing what was sent with what is there. */
export function itemKey(i: PrItemInput): string {
  return JSON.stringify([
    (i.name ?? '').trim(), (i.detail ?? '') || null, num(i.qty), (i.unit ?? '') || null,
    num(i.budget), day(i.neededBy), i.stockLocationId || null,
  ]);
}

/** Did the edit change the item lines (content or order)? */
export function itemsChanged(existing: PrItemInput[], incoming: PrItemInput[]): boolean {
  if (existing.length !== incoming.length) return true;
  return existing.some((e, n) => itemKey(e) !== itemKey(incoming[n]));
}

/** The lines to write, refusing a line with no name or a quantity that is not above zero. */
export function itemsToWrite(incoming: PrItemInput[]): { error: string } | { rows: Record<string, unknown>[] } {
  const lines = incoming.filter((i) => (i.name ?? '').trim());
  const bad = lines.find((i) => !(Number(i.qty) > 0));
  if (bad) return { error: `Enter a quantity greater than 0 for "${bad.name.trim()}"` };
  return {
    rows: lines.map((i) => ({
      name: i.name.trim(), detail: i.detail || null, qty: Number(i.qty), unit: i.unit || null,
      budget: num(i.budget), neededBy: i.neededBy ? new Date(String(i.neededBy)) : null,
      stockLocationId: i.stockLocationId || null,
    })),
  };
}
