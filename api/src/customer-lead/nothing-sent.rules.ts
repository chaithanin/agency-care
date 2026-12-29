import { isRespondIo, withoutEmptyFields } from '../home/feed-facts.rules';

/**
 * The word "null" is not a value (owner, 2026-12-29, with a phone screenshot of Online Leads whose cards
 * read "null · null", "Interested in null" and "From respond.io AI Agent. Buyer type: null.").
 *
 * respond.io's AI Agent makes the customer and its note through our routes (POST /customer-leads and
 * POST /customer-leads/:id/records), under an account of its own. A field its workflow had no answer for comes
 * as the WORD "null" or "undefined", and it was saved as written: a phone, an e-mail, a nationality
 * and a project of "null". From now on such a value is not saved: a new customer is left without it,
 * an edit leaves the field as it was. The records saved before stay as they are; the pages show them
 * without it (web/src/utils/shownValue.ts).
 *
 * Only those two words, never a blank, "-" or "N/A": a blank is how a form clears a field, and a
 * person may type the others on purpose.
 *
 * No database here, so a test can load it directly.
 */
const NOTHING_SENT = /^\s*(?:null|undefined)\s*$/i;

/** The word a template writes for a value it did not have. */
export const saysNothing = (v: unknown): boolean => typeof v === 'string' && NOTHING_SENT.test(v);

/** A value worth showing: a string that is not blank and not "null" or "undefined", trimmed; else null. */
export const said = (v: unknown): string | null => (typeof v === 'string' && v.trim() && !saysNothing(v) ? v.trim() : null);

/**
 * The fields as sent, without the ones that say nothing; a list loses its "null" entries. Anything not
 * a plain object comes back as it was.
 */
export function withoutNothingSent<T>(dto: T): T {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) return dto;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(dto as Record<string, unknown>)) {
    if (saysNothing(v)) continue;
    out[k] = Array.isArray(v) ? v.filter((x) => !saysNothing(x)) : v;
  }
  return out as T;
}

/**
 * A record's data as sent: no field that says nothing, and the Details respond.io writes (a text that
 * starts "From respond.io") without its empty parts, "Buyer type: null." among them. What a person
 * typed in the note box is kept as typed, as on the customer's page (record-details.rules.ts).
 */
export function recordDataAsSent<T>(data: T): T {
  const d = withoutNothingSent(data);
  if (!d || typeof d !== 'object' || Array.isArray(d)) return d;
  const r = d as Record<string, unknown>;
  if (typeof r.description !== 'string' || !isRespondIo(null, r.description)) return d;
  const description = withoutEmptyFields(r.description);
  return { ...r, description } as T;
}
