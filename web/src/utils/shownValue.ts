/**
 * A value that says nothing is shown as nothing (owner, 2026-12-29, with a phone screenshot of the
 * Online Leads list: "Please fix this page also to be visual better understanding more smart view").
 * The cards read "null · null", "Interested in null", a line that said only "null", and a note
 * "From respond.io AI Agent. Buyer type: null. respond.io contact id: 612819760".
 *
 * respond.io's AI Agent writes the WORD "null" (or "undefined") into a field it had no answer for, and
 * customers were saved with it. Those records stay as they are; this is how they are SHOWN. The server
 * no longer saves the word (api/src/customer-lead/nothing-sent.rules.ts).
 *
 * Only blank, "null" and "undefined" are nothing here. A seller may write "-", "N/A" or "none" on
 * purpose, and the server's feed rules (api/src/home/feed-facts.rules.ts) drop those only from what an
 * outside writer sent; a list cannot tell the two apart in one text.
 *
 * No imports, so a test can load it directly.
 */
const NOTHING = /^(?:null|undefined)?$/i;

/** The value as it is shown: trimmed, or null when it is blank, "null" or "undefined". */
export function shown(v: string | null | undefined): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  return NOTHING.test(s) ? null : s;
}

/** The values that say something, each once, joined: "081 234 5678 · nina@mail.com". '' when none does. */
export function joinShown(values: readonly (string | null | undefined)[], separator = ' · '): string {
  return [...new Set(values.map(shown).filter((v): v is string => v !== null))].join(separator);
}

/** A sentence or a line that is a label with nothing after it: "Buyer type: null.", "Budget: undefined", "Unit: ." */
const EMPTY_FIELD = /^\s*[^:\n]{1,40}:\s*(?:(?:null|undefined)\s*[.;]?|[.;])\s*$/i;

/**
 * A text without its empty fields: "From respond.io AI Agent. Buyer type: null. respond.io contact id:
 * 612819760" reads "From respond.io AI Agent. respond.io contact id: 612819760". Everything else is kept
 * as it was written, so "Price: 1.5 million." survives the split and "Details:" keeps the line below it.
 */
export function withoutEmptyFields(text: string | null | undefined): string {
  const s = String(text ?? '');
  if (!s.trim()) return '';
  // each piece ends at its full stop, semicolon or line break (a look-behind would do it, but an
  // iPhone before iOS 16.4 cannot read one, and the whole page would fail to load)
  const pieces = s.match(/[^.;\n]*[.;\n]|[^.;\n]+$/g) ?? [];
  return pieces.filter((piece) => !EMPTY_FIELD.test(piece)).join('').replace(/[ \t]{2,}/g, ' ').trim();
}
