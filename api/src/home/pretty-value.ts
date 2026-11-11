/**
 * Turning an audit log value into something a person can read, for the Activity Feed's
 * "What changed" rows (owner, 2026-11-11: the checklist row showed raw JSON).
 *
 * ── What it was ────────────────────────────────────────────────────────────
 *
 * `pretty()` ended in `JSON.stringify(v)` for anything that was an object, so ticking a box on the
 * before-visit checklist produced a row reading
 *
 *     Checklist    — → {"brochure":false,"priceList":false,"promotion":false,"contract":true,...}
 *
 * The one thing the reader wants — which box was ticked — is the hardest thing to find in that.
 * `workflowSteps` is written the same way and reads the same way.
 *
 * ── Why this takes no label registry ───────────────────────────────────────
 *
 * The obvious move is to import the checklist's own labels. There are TWO arrays called
 * CHECKLIST_ITEMS in this codebase — the before-visit one in visit/visit-workflow.service.ts
 * (brochure, priceList, …) and the agency-onboarding one in
 * agency-onboarding/onboarding-catalogue.ts — with different keys, so an import would be a coin
 * flip, and `workflowSteps`' STEP_LABELS is not exported at all. Keying off the field name would
 * make this file a third place that has to agree with both.
 *
 * So the keys are labelled the same way the field names already are, by `labelFromKey`. For the
 * before-visit checklist that lands on the list's own wording for five of its six keys
 * (Brochure, Price List, Promotion, Contract, Marketing Materials). The sixth diverges and it is
 * worth knowing why: `appointmentSet` reads "Appointment Set" where the list says "Appointment
 * Confirmed", because the label was renamed and the KEY was deliberately kept for data
 * compatibility. A label registry here would fix that one word at the cost of a third place that
 * has to agree with two different arrays — so the one word stays wrong on purpose.
 *
 * This module imports nothing so a test can load it directly.
 */

/** nextActionType → Next action type. Shared with the field labels, hence exported. */
export function labelFromKey(k: string): string {
  return k.replace(/([A-Z])/g, ' $1').replace(/[_-]+/g, ' ')
    .replace(/^./, (c) => c.toUpperCase()).trim();
}

/** Is every value in this object a boolean? That is the shape of a checklist. */
function isFlagMap(o: Record<string, unknown>): boolean {
  const vs = Object.values(o);
  return vs.length > 0 && vs.every((v) => typeof v === 'boolean');
}

/**
 * One audit value as a line of text. Never the empty string: a blank cell in a before/after pair
 * reads as "we do not know", which is a different claim from "nothing".
 */
export function prettyValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (v instanceof Date) return v.toISOString().slice(0, 16).replace('T', ' ');
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return v.slice(0, 16).replace('T', ' ');

  if (Array.isArray(v)) {
    // An empty list is a fact worth stating plainly; `[]` and JSON braces are not.
    if (v.length === 0) return 'None';
    return v.map((x) => prettyValue(x)).join(', ');
  }

  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o);
    if (keys.length === 0) return 'None';

    if (isFlagMap(o)) {
      // A checklist (or workflowSteps). The ticked ones are the news; the count is what makes
      // "two of them" readable without listing the six that are not ticked.
      const on = keys.filter((k) => o[k] === true).map(labelFromKey);
      return on.length === 0
        ? `None of ${keys.length}`
        : `${on.join(', ')} (${on.length} of ${keys.length})`;
    }

    // Anything else: key: value pairs rather than JSON punctuation. A nested object recurses, so a
    // deep one reads as a run-on line — acceptable for a rare tail, and still better than braces.
    return keys.map((k) => `${labelFromKey(k)}: ${prettyValue(o[k])}`).join(' · ');
  }

  return String(v);
}
