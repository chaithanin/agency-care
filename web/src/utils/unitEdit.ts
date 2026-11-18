/**
 * What the Price List edit dialog sends - pure, so it can be tested (2026-11-18).
 *
 * It used to send the whole form, status included, as it was when the dialog opened. A deal that
 * reserved the room while the dialog was open had its hold written over by a price-only save.
 *
 * Now only the fields that were changed are sent. When the status is one of them, the status it
 * was changed FROM goes with it (`expectedStatus`), so the server can refuse the edit if somebody
 * else moved the unit in between.
 */
export function unitEditPatch<T extends Record<string, string>>(before: T, after: T): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of Object.keys(after)) if (after[k] !== before[k]) out[k] = after[k];
  if ('status' in out) out.expectedStatus = before.status ?? '';
  return out;
}
