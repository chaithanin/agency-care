/**
 * Call campaigns: a round of calls with one purpose (owner, 2026-12-06: "add that we can report
 * activities as call to invite for Grand Opening of LOVE IT SHOWROOM so we can see report which
 * sales call them to invite them").
 *
 * A campaign is a name and, optionally, the days it runs. A call is put in it either when it is
 * logged (Log a call, an agency's Call button) or afterwards - most calls arrive from the phones
 * through SureMDM, and the person who made one can say what it was for. Each call carries how the
 * other side answered, so the report can say not only who was called but who is coming.
 *
 * This module imports nothing, so a test can load it.
 */

/**
 * The invitation result (owner's spec, 2026-12-06): Confirmed, Interested, Declined, Pending.
 *
 * The first version (earlier the same day) stored yes / maybe / no / call_back. Those rows are not
 * rewritten; they are READ as the result they meant (LEGACY_RESPONSE), and "call back" - which is
 * how the call went, not an answer - became a call status (special-task.rules.ts).
 */
export const CAMPAIGN_RESPONSES = [
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'interested', label: 'Interested' },
  { key: 'declined', label: 'Declined' },
  { key: 'pending', label: 'Pending' },
] as const;

export type CampaignResponse = (typeof CAMPAIGN_RESPONSES)[number]['key'];

const RESPONSE_KEYS: readonly string[] = CAMPAIGN_RESPONSES.map((r) => r.key);

/** The first version's words, and the result each one meant. */
export const LEGACY_RESPONSE: Record<string, CampaignResponse> = { yes: 'confirmed', maybe: 'interested', no: 'declined', call_back: 'pending' };

/** A result the caller sent (or an older row holds), or null - an unknown word is not stored as if it meant something. */
export function readResponse(v: unknown): CampaignResponse | null {
  const s = typeof v === 'string' ? v.trim() : '';
  if (RESPONSE_KEYS.includes(s)) return s as CampaignResponse;
  return LEGACY_RESPONSE[s] ?? null;
}

export const CAMPAIGN_NAME_MAX = 120;

/** A campaign name, tidied; or the reason it cannot be one. */
export function readCampaignName(v: unknown): { name: string } | { error: string } {
  const name = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  if (name.length < 2) return { error: 'Give the campaign a name' };
  if (name.length > CAMPAIGN_NAME_MAX) return { error: `A campaign name is at most ${CAMPAIGN_NAME_MAX} characters` };
  return { name };
}

/** YYYY-MM-DD or nothing; anything else is a mistake worth saying out loud. */
export function readDay(v: unknown): { day: string | null } | { error: string } {
  if (v == null || v === '') return { day: null };
  const s = String(v).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(new Date(`${s}T00:00:00Z`).getTime())) {
    return { error: `Not a date: ${s}` };
  }
  return { day: s };
}

/** The one rule for who may put a call in a campaign, or take it out: whoever made it, or a manager. */
export function mayTagCall(
  call: { employeeId: string | null; createdById: string | null },
  me: { userId: string; employeeId: string | null; isManager: boolean },
): boolean {
  if (me.isManager) return true;
  if (call.createdById && call.createdById === me.userId) return true;
  return !!me.employeeId && call.employeeId === me.employeeId;
}
