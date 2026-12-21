/**
 * The notification events across every module (Baseline v1.0 · module 8).
 *
 * Lead 3 · Task 4 · Inventory 6 · Construction 5 · Promotion 5 · Training 5 = 28,
 * plus Agency (Booking) 4 — agency activity coming from the Booking system
 * (docs/AGENCY_QUOTATION_DISCOUNT_REQUIREMENTS.md AC-01, AC-05).
 * Each module calls NotificationOutboxService.notify() with one of these keys when
 * the thing happens. Kept here as data so the settings screen and the seed share
 * one source of truth.
 */

export interface EventDef {
  key: string;
  group: 'lead' | 'task' | 'inventory' | 'construction' | 'promotion' | 'training' | 'agency';
  label: string;
  description?: string;
  defaultSystem?: boolean;
  defaultLine?: boolean;
  defaultEmail?: boolean;
}

export const NOTIFICATION_EVENTS: EventDef[] = [
  // ── Lead (3) ──
  { key: 'lead_created', group: 'lead', label: 'New lead created' },
  { key: 'lead_assigned', group: 'lead', label: 'Lead assigned to me', defaultLine: true },
  { key: 'lead_status_changed', group: 'lead', label: 'Lead status changed' },
  // ── Task (4) ──
  { key: 'task_assigned', group: 'task', label: 'Task assigned to me', defaultLine: true },
  { key: 'task_due_soon', group: 'task', label: 'Task due soon', defaultLine: true },
  { key: 'task_overdue', group: 'task', label: 'Task overdue', defaultLine: true, defaultEmail: true },
  { key: 'task_completed', group: 'task', label: 'Task completed' },
  // ── Inventory (6) ──
  { key: 'stock_low', group: 'inventory', label: 'Stock below minimum', defaultEmail: true },
  { key: 'pr_submitted', group: 'inventory', label: 'Purchase request submitted' },
  { key: 'pr_approved', group: 'inventory', label: 'Purchase request approved', defaultLine: true },
  { key: 'pr_rejected', group: 'inventory', label: 'Purchase request rejected', defaultLine: true },
  { key: 'stock_received', group: 'inventory', label: 'Stock received' },
  { key: 'stock_distributed', group: 'inventory', label: 'Brochures distributed' },
  // ── Construction (5) ──
  { key: 'construction_upcoming', group: 'construction', label: 'Construction update upcoming' },
  { key: 'construction_due', group: 'construction', label: 'Construction update due', defaultLine: true },
  { key: 'construction_overdue', group: 'construction', label: 'Construction update overdue', defaultLine: true, defaultEmail: true },
  { key: 'construction_submitted', group: 'construction', label: 'Construction update submitted' },
  { key: 'construction_approved', group: 'construction', label: 'Construction update approved' },
  // ── Promotion (5) ──
  { key: 'promo_created', group: 'promotion', label: 'New promotion published' },
  { key: 'promo_message_sent', group: 'promotion', label: 'External message sent' },
  { key: 'quota_unit_added', group: 'promotion', label: 'Unit added to a campaign' },
  { key: 'quota_unit_moved', group: 'promotion', label: 'Unit moved between campaigns' },
  { key: 'promo_expiring', group: 'promotion', label: 'Promotion expiring soon', defaultEmail: true },
  // ── Training (5) ──
  { key: 'course_assigned', group: 'training', label: 'Course assigned to me', defaultLine: true, defaultEmail: true },
  { key: 'attempt_passed', group: 'training', label: 'Course passed' },
  { key: 'attempt_failed', group: 'training', label: 'Course not passed' },
  { key: 'course_updated', group: 'training', label: 'Course updated to a new version' },
  { key: 'certificate_issued', group: 'training', label: 'Certificate issued' },
  // ── Agency activity from Booking (5) ──
  // Only discount requests and the daily summary are on by default; the activity feed would be noise for most people.
  // Anyone can turn a row on for themselves in Notification Settings, or an admin per role.
  { key: 'agency_discount_requested', group: 'agency', label: 'Agency requested a discount', defaultSystem: true },
  { key: 'agency_quotation_issued', group: 'agency', label: 'Agency issued a quotation', defaultSystem: false },
  { key: 'agency_pricelist_downloaded', group: 'agency', label: 'Agency downloaded a price list', defaultSystem: false },
  { key: 'agency_login', group: 'agency', label: 'Agency logged in to Booking', defaultSystem: false },
  { key: 'agency_daily_summary', group: 'agency', label: 'Agency activity — daily summary (08:30)', defaultSystem: true },
];

export const EVENT_KEYS = new Set(NOTIFICATION_EVENTS.map((e) => e.key));

export const GROUP_LABELS: Record<EventDef['group'], string> = {
  lead: 'Lead', task: 'Task', inventory: 'Inventory',
  construction: 'Construction', promotion: 'Promotion', training: 'Training',
  agency: 'Agency (Booking)',
};
