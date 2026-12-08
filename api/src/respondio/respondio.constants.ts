// respond.io integration constants. Lifecycle names are workspace-specific — these are the values
// seen in the live GTG workspace (New Lead / Email / Agent / Automated email (report)). The map is a
// starting point; it only informs display. Which contacts may become customers is lifecycleIsLead in
// respondio-sync.rules.ts, which is stricter on purpose.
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

export const RESPONDIO_DEFAULTS = {
  base: 'https://api.respond.io/v2',
  timezone: 'Asia/Bangkok',
  pageSize: 99,
  messagePageSize: 50,
  gapMs: 250,
  maxRetries: 4,
  timeoutMs: 20000,
};
