// Shared status → color/label system (UX-009). One source of truth so the same status word
// never shows neutral-grey on one screen and error-red on another. MUI Chip color names.
// Roll pages onto this incrementally: `<Chip color={statusColor(s)} label={statusLabel(s)} />`.

export type ChipColor = 'default' | 'primary' | 'secondary' | 'info' | 'success' | 'warning' | 'error';

const COLORS: Record<string, ChipColor> = {
  // neutral / not-started
  draft: 'default',
  new: 'default',
  // in-progress / attention
  pending: 'warning',
  pending_approval: 'warning',
  waiting: 'warning',
  in_progress: 'info',
  processing: 'info',
  accepted: 'info',
  active: 'success',
  upcoming: 'info',
  reauth_required: 'warning',
  token_expired: 'warning',
  // positive terminal
  approved: 'success',
  confirmed: 'success',
  done: 'success',
  completed: 'success',
  published: 'success',
  partially_published: 'warning',
  paid: 'success',
  sent: 'success',
  // negative / stopped — ALWAYS distinguishable from neutral
  rejected: 'error',
  failed: 'error',
  error: 'error',
  overdue: 'error',
  refunded: 'error',
  sold_out: 'warning',
  // cancelled: a stopped-but-not-failed state — one consistent choice app-wide
  cancelled: 'default',
  disconnected: 'default',
  inactive: 'default',
};

export function statusColor(status?: string | null): ChipColor {
  if (!status) return 'default';
  return COLORS[status.toLowerCase()] ?? 'default';
}

/** Human label: snake_case → Title Case. */
export function statusLabel(status?: string | null): string {
  if (!status) return '—';
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Emoji glyph so status is never conveyed by color alone (accessibility, UX-013). */
export function statusIcon(status?: string | null): string {
  const c = statusColor(status);
  if (c === 'success') return '✓';
  if (c === 'error') return '✕';
  if (c === 'warning') return '⚠';
  if (c === 'info') return '•';
  return '○';
}
