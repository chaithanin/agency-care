/**
 * Call campaigns on the web (owner, 2026-12-06: calls inviting people to the Grand Opening of LOVE
 * IT SHOWROOM, and a report of which sales called whom).
 *
 * The answers are the server's list (api/src/calling/call-campaign.rules.ts CAMPAIGN_RESPONSES),
 * repeated here because web cannot import from api; a test checks the two are identical.
 */

export const CAMPAIGN_RESPONSES = [
  { key: 'yes', label: 'Will come' },
  { key: 'maybe', label: 'Maybe' },
  { key: 'no', label: "Won't come" },
  { key: 'call_back', label: 'Call back later' },
] as const;

export type CampaignResponse = (typeof CAMPAIGN_RESPONSES)[number]['key'];

export const RESPONSE_COLOR: Record<CampaignResponse | 'none', 'success' | 'info' | 'error' | 'warning' | 'default'> = {
  yes: 'success', maybe: 'info', no: 'error', call_back: 'warning', none: 'default',
};

export function responseLabel(key?: string | null): string {
  return CAMPAIGN_RESPONSES.find((r) => r.key === key)?.label ?? 'No answer recorded';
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

/** Where the report lives. */
export const CAMPAIGN_REPORT_PATH = '/calls/invites';
