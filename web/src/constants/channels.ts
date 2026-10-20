// Online contact channels — the one list shared by Lead Registration, the office-visit form and
// Gallery Appointments. The API keeps the same keys (api/src/appointment/gallery.rules.ts) and CRM 360
// counts visits by them.
//
// "Direct Call" used to be listed here. A phone call is not an online channel: it is now its own
// branch — Lead Source "Call", and Direct Customer → Call on appointments. It stays readable on old
// records (LEGACY_CHANNELS) but is no longer offered.

export interface ChannelOption { value: string; label: string }

export const ONLINE_CHANNELS: ChannelOption[] = [
  { value: 'facebook', label: 'Facebook' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'google_ads', label: 'Google Ads (Website)' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'line', label: 'LINE' },
  { value: 'line_official', label: 'LINE Official' },
  { value: 'tiktok', label: 'Tiktok' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'other', label: 'Other' },
];

/** Values older records may still carry — shown, never offered. */
export const LEGACY_CHANNELS: ChannelOption[] = [
  { value: 'direct_call', label: 'Direct Call' },
];

/** Every stored value that is a known key (so it is not mistaken for "Other" free text). */
export const ONLINE_CHANNEL_KEYS = new Set([...ONLINE_CHANNELS, ...LEGACY_CHANNELS].map((c) => c.value));

/** Display a stored channel value: known key → label; free text → as typed. */
export function channelLabel(v?: string | null): string {
  if (!v) return '';
  return [...ONLINE_CHANNELS, ...LEGACY_CHANNELS].find((c) => c.value === v)?.label ?? v;
}

/**
 * Options for a channel dropdown. An older record that still carries a retired value keeps it
 * selectable (marked as such), so opening and saving it does not silently change what it says.
 */
export function channelOptions(current?: string | null): ChannelOption[] {
  const legacy = LEGACY_CHANNELS.find((c) => c.value === current);
  return legacy ? [...ONLINE_CHANNELS, { value: legacy.value, label: `${legacy.label} (older record)` }] : ONLINE_CHANNELS;
}
