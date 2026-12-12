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

/**
 * How many people are coming (owner, 2026-12-10: "how many people will attened under each agency").
 *
 * The number is told with the answer, so it is kept on the call attempt that recorded the answer
 * (`call_history.campaign_guest_count`), the same way the answer itself is. A headcount belongs to
 * a Confirmed or an Interested answer only: someone who declined or has not decided is bringing
 * nobody yet, and storing a number beside those answers would be counted by nobody and trusted by
 * whoever read it next.
 *
 * The invitee is part of the count - "2" is the person called and one more. Zero is therefore not a
 * headcount but a Declined, and is refused rather than stored as a confirmed nobody. The upper bound
 * only catches a slip of the keyboard (a phone number typed in the wrong box); a coach-load from one
 * agency still fits under it.
 */
export const GUEST_COUNT_MAX = 500;
export const GUEST_RESPONSES: readonly CampaignResponse[] = ['confirmed', 'interested'];

/** Does this answer carry a headcount? */
export function takesGuestCount(r: CampaignResponse | null | undefined): boolean {
  return !!r && GUEST_RESPONSES.includes(r);
}

/**
 * The headcount a caller sent, checked against the answer it goes with. Empty means "not told yet"
 * and is stored as nothing, never as zero.
 */
export function readGuestCount(v: unknown, response: CampaignResponse | null): { value: number | null } | { error: string } {
  if (v == null || (typeof v === 'string' && v.trim() === '')) return { value: null };
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > GUEST_COUNT_MAX) {
    return { error: `The number of people coming is a whole number from 1 to ${GUEST_COUNT_MAX}` };
  }
  if (!takesGuestCount(response)) return { error: 'The number of people coming goes with a Confirmed or Interested result' };
  return { value: n };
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
