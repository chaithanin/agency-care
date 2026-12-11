/**
 * Where a deal's customer came from, for the card (owner, 2026-12-10, 51.jpg: "show the lead source -
 * manual or automatic, and the channel"). Pure.
 *
 * Built on the origin the customer list already uses (`onlineOriginOf`: Zoho, Facebook Lead Ads,
 * WhatsApp, respond.io ... or "Created in Agency Care"), so the card and the list cannot disagree,
 * plus how it got here:
 *   manual  somebody typed the customer in;
 *   auto    it arrived by itself from a connected system (Zoho, Meta, respond.io);
 *   import  it was loaded from a file or an old system (Venio, Excel, the Mango sales report).
 * The channel (Facebook, Instagram, WhatsApp, LINE ...) is the customer's `onlineChannel`, or the one
 * the origin itself names. Nothing is guessed: a customer with no channel shows none.
 */
import { onlineOrigins, onlineOriginOf } from '../online-sale/online-queue.rules';

export type SourceMode = 'manual' | 'auto' | 'import';
export const MODE_LABEL: Record<SourceMode, string> = { manual: 'Added by hand', auto: 'Automatic', import: 'Imported' };

const AUTO = new Set(['zoho', 'fb_lead_ads', 'ig_lead_ads', 'whatsapp', 'fb_message', 'ig_message', 'respondio']);
const IMPORT = new Set(['venio', 'excel', 'mango']);
/** The channel an origin names by itself, for a row that has no `onlineChannel`. */
const ORIGIN_CHANNEL: Record<string, string> = {
  fb_lead_ads: 'facebook', fb_message: 'facebook', ig_lead_ads: 'instagram', ig_message: 'instagram', whatsapp: 'whatsapp',
};

export interface LeadSource {
  mode: SourceMode;
  modeLabel: string;
  origin: string;
  originLabel: string;
  /** An `onlineChannel` key (facebook, instagram, whatsapp, line_official ...); null when none is known. */
  channel: string | null;
}

export function leadSourceOf(
  lead: { dataSource?: string | null; onlineChannel?: string | null } | null | undefined,
  showRespondIo: boolean,
): LeadSource | null {
  if (!lead) return null;
  const origin = onlineOriginOf(lead.dataSource, lead.onlineChannel, showRespondIo);
  const mode: SourceMode = AUTO.has(origin) ? 'auto' : IMPORT.has(origin) ? 'import' : 'manual';
  const label = onlineOrigins(showRespondIo).find((o) => o.key === origin)?.label ?? origin;
  // 'other' is what the importers write when they could not tell, so it is shown as no channel
  const typed = (lead.onlineChannel || '').trim();
  const channel = (typed && typed !== 'other' ? typed : '') || ORIGIN_CHANNEL[origin] || null;
  return { mode, modeLabel: MODE_LABEL[mode], origin, originLabel: label, channel };
}
