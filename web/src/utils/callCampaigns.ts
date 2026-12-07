/**
 * Call campaigns / special tasks on the web (owner, 2026-12-06: "Special Task - Grand Opening LOVE
 * IT SHOWROOM": sales call customers to invite them, and a report of who called whom and how it went).
 *
 * The invitation results and call statuses are the server's lists (api/src/calling/call-campaign.rules.ts
 * CAMPAIGN_RESPONSES, api/src/calling/special-task.rules.ts CALL_STATUSES), repeated here because web
 * cannot import from api; a test checks they are identical.
 */

export const CAMPAIGN_RESPONSES = [
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'interested', label: 'Interested' },
  { key: 'declined', label: 'Declined' },
  { key: 'pending', label: 'Pending' },
] as const;

export type CampaignResponse = (typeof CAMPAIGN_RESPONSES)[number]['key'];

/** Answers saved before the special task (Will come / Maybe / Won't come / Call back later), read as today's. */
const LEGACY_RESPONSE: Record<string, CampaignResponse> = { yes: 'confirmed', maybe: 'interested', no: 'declined', call_back: 'pending' };

/** A saved answer as one of today's four, or null. */
export function readResponse(key?: string | null): CampaignResponse | null {
  if (!key) return null;
  if (CAMPAIGN_RESPONSES.some((r) => r.key === key)) return key as CampaignResponse;
  return LEGACY_RESPONSE[key] ?? null;
}

export const RESPONSE_COLOR: Record<CampaignResponse | 'none', 'success' | 'info' | 'error' | 'warning' | 'default'> = {
  confirmed: 'success', interested: 'info', declined: 'error', pending: 'warning', none: 'default',
};

export function responseColor(key?: string | null) {
  return RESPONSE_COLOR[readResponse(key) ?? 'none'];
}

export function responseLabel(key?: string | null): string {
  const k = readResponse(key);
  return CAMPAIGN_RESPONSES.find((r) => r.key === k)?.label ?? 'No result yet';
}

/** How a call attempt went. "Called" and "Call Back" count as reaching the customer. */
export const CALL_STATUSES = [
  { key: 'called', label: 'Called' },
  { key: 'no_answer', label: 'No Answer' },
  { key: 'busy', label: 'Busy' },
  { key: 'invalid_number', label: 'Invalid Number' },
  { key: 'call_back', label: 'Call Back' },
] as const;

export type CallStatus = (typeof CALL_STATUSES)[number]['key'];

export const STATUS_COLOR: Record<CallStatus | 'none', 'success' | 'info' | 'error' | 'warning' | 'default'> = {
  called: 'success', no_answer: 'default', busy: 'warning', invalid_number: 'error', call_back: 'info', none: 'default',
};

export function statusLabel(key?: string | null): string {
  return CALL_STATUSES.find((s) => s.key === key)?.label ?? '—';
}

export function statusColor(key?: string | null) {
  return STATUS_COLOR[(CALL_STATUSES.find((s) => s.key === key)?.key ?? 'none') as CallStatus | 'none'];
}

export interface CallCampaign {
  id: string; name: string; active: boolean; startsOn: string | null; endsOn: string | null; calls: number;
}

/** "1 Dec – 14 Dec 2026", "from 1 Dec 2026", or '' - for a campaign's chip. */
export function campaignDays(c: Pick<CallCampaign, 'startsOn' | 'endsOn'>, fmt: (d: string) => string): string {
  if (c.startsOn && c.endsOn) return `${fmt(c.startsOn)} – ${fmt(c.endsOn)}`;
  if (c.startsOn) return `from ${fmt(c.startsOn)}`;
  if (c.endsOn) return `until ${fmt(c.endsOn)}`;
  return '';
}

/** One pasted line of a customer list: "name, phone, salesperson code or name" - tabs (from Excel) or commas. */
export function parsePastedRows(text: string): Array<{ name: string; phone: string; employee: string }> {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
    const cells = (line.includes('\t') ? line.split('\t') : line.split(',')).map((c) => c.trim());
    return { name: cells[0] ?? '', phone: cells[1] ?? '', employee: cells[2] ?? '' };
  });
}

/** Where the report lives. */
export const CAMPAIGN_REPORT_PATH = '/calls/invites';
