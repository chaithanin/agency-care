// Shared status → color/label system (UX-009). One source of truth so the same status word
// never shows neutral-grey on one screen and error-red on another. MUI Chip color names.
// Roll pages onto this incrementally: `<Chip color={statusColor(s)} label={statusLabel(s)} />`.
//
// Some words mean different things in different places ("high" is bad as a priority but good
// as an interest level; "confirmed" is a step on a visit plan but an end state on a deposit).
// Those live in a named DOMAIN that overrides the general map — pass it as the 2nd argument:
// `statusColor(unit.status, 'unit')`. Anything not in the domain falls back to the general map.
//
// House rules (keep them when adding words):
//   default  = not started, or stopped-but-not-failed (draft, cancelled, closed, sold)
//   info     = moving along (in progress, scheduled, submitted, under review)
//   primary  = committed next step on a lifecycle (confirmed plan, on route)
//   warning  = needs someone's attention (pending approval, missed, partial)
//   success  = good end state (approved, done, paid, published)
//   error    = went wrong (rejected, failed, overdue, lost) — never used for a neutral stop

export type ChipColor = 'default' | 'primary' | 'secondary' | 'info' | 'success' | 'warning' | 'error';

export type StatusDomain = 'general' | 'plan' | 'unit' | 'priority' | 'interest' | 'target' | 'risk' | 'health' | 'capacity' | 'conversation';

const GENERAL: Record<string, ChipColor> = {
  // neutral / not-started
  draft: 'default',
  new: 'default',
  new_lead: 'default',
  in_stock: 'default',
  calculated: 'default', // Phase 3 — worked out, but nobody has submitted it yet
  followed_up: 'default',
  rescheduled: 'default',
  postponed: 'default',
  waiting: 'default',
  not_verified: 'default',
  expired: 'default',
  // moving along
  in_progress: 'info',
  processing: 'info',
  accepted: 'info',
  assigned: 'info',
  contacted: 'info',
  qualification: 'info',
  scheduled: 'info',
  sending: 'info',
  submitted: 'info',
  under_review: 'info',
  uploaded: 'info',
  upcoming: 'info',
  ringing: 'info',
  partial: 'info',
  waiting_confirmation: 'info',
  closer_review: 'info',
  appointment_set: 'info',
  waiting_agency: 'info',
  purchasing: 'info',
  ordered: 'info',
  pending_review: 'info',
  checked_in: 'info',
  running: 'info',
  copied: 'info',
  updated: 'info',
  changed: 'info',
  retrying: 'warning',
  // committed next step
  confirmed: 'success',
  on_route: 'primary',
  pending_report: 'primary',
  pending_checkin: 'primary',
  appointment: 'primary',
  site_visit: 'primary',
  onboarding: 'secondary',
  training: 'secondary',
  marketing_support: 'secondary',
  // needs attention
  pending: 'warning',
  pending_approval: 'warning',
  on_hold: 'warning', // Phase 3 — a commission entry parked on purpose
  pending_plan: 'warning',
  waiting_approval: 'warning',
  signing: 'warning',
  due: 'warning',
  open: 'warning',
  at_risk: 'warning',
  expiring: 'warning',
  need_review: 'warning',
  need_manager: 'warning',
  follow_up: 'warning',
  no_show: 'warning',
  no_answer: 'warning',
  need_attention: 'warning',
  evaluation: 'warning',
  approval: 'warning',
  agreement: 'warning',
  missed: 'warning',
  repair: 'warning',
  reauth_required: 'warning',
  token_expired: 'warning',
  partially_published: 'warning',
  sold_out: 'warning',
  // good end state
  active: 'success',
  active_agency: 'success',
  first_sale: 'success',
  approved: 'success',
  ready_for_payment: 'info', // Phase 3 — approved and queued for Finance
  verified: 'success',
  done: 'success',
  completed: 'success',
  published: 'success',
  deployed: 'success',
  received: 'success',
  paid: 'success',
  sent: 'success',
  success: 'success',
  won: 'success',
  on_track: 'success',
  created: 'success',
  passed: 'success',
  valid: 'success',
  // went wrong — ALWAYS distinguishable from neutral
  rejected: 'error',
  reversed: 'error', // Phase 2/3 — money that went back out
  failed: 'error',
  error: 'error',
  overdue: 'error',
  refunded: 'error',
  missing: 'error',
  not_qualified: 'error',
  lost: 'error',
  critical: 'error',
  blocked: 'error',
  damaged: 'error',
  incorrect: 'error',
  not_found: 'error',
  // stopped-but-not-failed: one consistent choice app-wide
  cancelled: 'default',
  closed: 'default',
  ended: 'default',
  disconnected: 'default',
  inactive: 'default',
};

const DOMAINS: Record<Exclude<StatusDomain, 'general'>, Record<string, ChipColor>> = {
  // visit plans / appointments: confirmed and on-route are steps, done is the end
  plan: { pending: 'warning', waiting_confirmation: 'info', confirmed: 'primary', on_route: 'primary', done: 'success', rescheduled: 'default', postponed: 'default', cancelled: 'default' },
  // unit availability for sale: only "available" is actionable; sold is a normal end, not an error
  unit: { available: 'success', reserved: 'warning', booked: 'info', sold: 'default' },
  // work priority: high needs attention first
  priority: { urgent: 'error', critical: 'error', high: 'error', important: 'warning', medium: 'warning', normal: 'info', follow_up: 'secondary', low: 'default' },
  // customer interest level: high is good news
  interest: { high: 'success', medium: 'warning', low: 'default' },
  // target attainment
  target: { met: 'success', partial: 'warning', missed: 'error' },
  // risk level: low risk is good news (unlike priority, where low is just neutral)
  risk: { low: 'success', medium: 'warning', high: 'error', critical: 'error' },
  // health / quality scale
  health: { excellent: 'success', good: 'success', fair: 'warning', poor: 'error', critical: 'error' },
  // load against capacity
  capacity: { ok: 'success', high: 'warning', full: 'warning', over: 'error' },
  // a chat thread: open is live and fine, close is a normal stop
  conversation: { open: 'success', close: 'default', closed: 'default' },
};

export function statusColor(status?: string | null, domain: StatusDomain = 'general'): ChipColor {
  if (!status) return 'default';
  const key = status.toLowerCase();
  if (domain !== 'general') {
    const hit = DOMAINS[domain][key];
    if (hit) return hit;
  }
  return GENERAL[key] ?? 'default';
}

/** Human label: snake_case → Sentence case words ("pending_approval" → "Pending Approval"). */
export function statusLabel(status?: string | null): string {
  if (!status) return '—';
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Glyph so status is never conveyed by color alone (accessibility, UX-013). */
export function statusIcon(status?: string | null, domain: StatusDomain = 'general'): string {
  const c = statusColor(status, domain);
  if (c === 'success') return '✓';
  if (c === 'error') return '✕';
  if (c === 'warning') return '⚠';
  if (c === 'info' || c === 'primary' || c === 'secondary') return '•';
  return '○';
}
