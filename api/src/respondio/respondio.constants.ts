// respond.io integration constants. Lifecycle names are workspace-specific — these are the values
// seen in the live GTG workspace (New Lead / Email / Agent / Automated email (report)). The map is a
// starting point; it only informs display/optional enrichment — the read-only sync never writes to
// CustomerLead, so an imperfect mapping is safe.
export const LIFECYCLE_MAP: Record<string, string> = {
  'New Lead': 'lead',
  Lead: 'lead',
  Email: 'lead',
  Agent: 'lead',
  'Automated email (report)': 'lead',
  Prospect: 'prospect',
  'Hot Lead': 'prospect',
  Opportunity: 'prospect',
  Negotiation: 'prospect',
  Payment: 'prospect',
  Won: 'customer',
  Customer: 'customer',
};

export function lifecycleToPrimaryType(lifecycle?: string | null): string | null {
  if (!lifecycle) return null;
  return LIFECYCLE_MAP[lifecycle] ?? null;
}

// Last 9 digits of a phone (after stripping non-digits) — used to match across formats.
export function phoneTail(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length < 8) return null;
  return digits.slice(-9);
}

export const RESPONDIO_DEFAULTS = {
  base: 'https://api.respond.io/v2',
  timezone: 'Asia/Bangkok',
  pageSize: 100,
  messagesPerContact: 50,
  maxRetries: 4,
  timeoutMs: 20000,
};
