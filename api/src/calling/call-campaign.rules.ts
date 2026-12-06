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

export const CAMPAIGN_RESPONSES = [
  { key: 'yes', label: 'Will come' },
  { key: 'maybe', label: 'Maybe' },
  { key: 'no', label: "Won't come" },
  { key: 'call_back', label: 'Call back later' },
] as const;

export type CampaignResponse = (typeof CAMPAIGN_RESPONSES)[number]['key'];

const RESPONSE_KEYS: readonly string[] = CAMPAIGN_RESPONSES.map((r) => r.key);

/** A response the caller sent, or null - an unknown word is not stored as if it meant something. */
export function readResponse(v: unknown): CampaignResponse | null {
  const s = typeof v === 'string' ? v.trim() : '';
  return RESPONSE_KEYS.includes(s) ? (s as CampaignResponse) : null;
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

/** A call as the report needs it: already decorated with who handled it and who it reached. */
export interface CampaignCall {
  id: string;
  employeeId: string | null;
  employeeName: string | null;
  campaignResponse: string | null;
  status: string;
  matchedAgencyId?: string | null;
  matchedLeadId?: string | null;
  fromNumber?: string | null;
  toNumber?: string | null;
  direction: string;
  contactName?: string | null;
}

/**
 * Who a call reached, as one key: the agency, else the lead, else the number, else the contact's
 * name. Two calls to the same agency are one agency invited, called twice.
 */
export function reachedKey(c: CampaignCall): string {
  if (c.matchedAgencyId) return `agency:${c.matchedAgencyId}`;
  if (c.matchedLeadId) return `lead:${c.matchedLeadId}`;
  const other = c.direction === 'inbound' ? c.fromNumber : c.toNumber;
  const digits = (other ?? '').replace(/\D/g, '');
  if (digits.length >= 8) return `number:${digits.slice(-9)}`;
  const name = (c.contactName ?? '').trim().toLowerCase();
  return name ? `name:${name}` : `call:${c.id}`;
}

export type ResponseCounts = Record<CampaignResponse | 'none', number>;

const emptyCounts = (): ResponseCounts => ({ yes: 0, maybe: 0, no: 0, call_back: 0, none: 0 });

export interface CampaignPerson {
  employeeId: string | null;
  name: string;
  calls: number;
  reached: number;
  responses: ResponseCounts;
}

/**
 * The report's figures: per salesperson, and in total. `reached` counts distinct people/agencies
 * (reachedKey), so calling the same agency three times is one invitation. A response counts once
 * per reached party - their LATEST answer - in the totals, so "will come" is a head count of
 * agencies, not of calls. Per person it is the latest answer that person got.
 *
 * `calls` must be newest first (the service orders them so).
 */
export function foldCampaign(calls: CampaignCall[]): { totals: { calls: number; reached: number; responses: ResponseCounts }; people: CampaignPerson[] } {
  const latest = new Map<string, string | null>();
  const people = new Map<string, { p: CampaignPerson; latest: Map<string, string | null> }>();
  for (const c of calls) {
    const who = reachedKey(c);
    if (!latest.has(who)) latest.set(who, c.campaignResponse);
    const pk = c.employeeId ?? '';
    let entry = people.get(pk);
    if (!entry) {
      entry = { p: { employeeId: c.employeeId, name: c.employeeName ?? 'Unknown', calls: 0, reached: 0, responses: emptyCounts() }, latest: new Map() };
      people.set(pk, entry);
    }
    entry.p.calls += 1;
    if (!entry.latest.has(who)) entry.latest.set(who, c.campaignResponse);
  }
  const count = (m: Map<string, string | null>): ResponseCounts => {
    const out = emptyCounts();
    for (const r of m.values()) {
      const k = readResponse(r);
      out[k ?? 'none'] += 1;
    }
    return out;
  };
  const list = [...people.values()].map(({ p, latest: l }) => ({ ...p, reached: l.size, responses: count(l) }));
  list.sort((a, b) => b.reached - a.reached || b.calls - a.calls || a.name.localeCompare(b.name));
  return { totals: { calls: calls.length, reached: latest.size, responses: count(latest) }, people: list };
}
