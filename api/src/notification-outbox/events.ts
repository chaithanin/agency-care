/**
 * The notification events across every module (Baseline v1.0 · module 8).
 *
 * Lead 3 · Task 4 · Inventory 6 · Construction 5 · Promotion 5 · Training 5 = 28,
 * plus Appointments 4 (Gallery Appointments) and Scheduled reminders 6 = 38,
 * plus Agency (Booking) 4 — what agencies do in the Booking system
 * (docs/AGENCY_QUOTATION_DISCOUNT_REQUIREMENTS.md AC-01, AC-05), plus 2 for sales support requests.
 * Each module calls NotificationOutboxService.notify() with one of these keys when
 * the thing happens. Kept here as data so the settings screen and the seed share
 * one source of truth.
 */

export interface EventDef {
  key: string;
  group: 'lead' | 'task' | 'inventory' | 'construction' | 'promotion' | 'training' | 'appointment' | 'scheduled' | 'agency';
  label: string;
  description?: string;
  defaultSystem?: boolean;
  defaultLine?: boolean;
  defaultEmail?: boolean;
}

export const NOTIFICATION_EVENTS: EventDef[] = [
  // ── Expenses (3) — owner, 2026-10-02: approving one used to tell nobody ──
  { key: 'expense_submitted', group: 'task', label: 'Expense waiting for approval', defaultSystem: true },
  { key: 'expense_approved', group: 'task', label: 'Expense approved', defaultSystem: true },
  { key: 'expense_rejected', group: 'task', label: 'Expense rejected', defaultSystem: true },

  // ── Lead (3) ──
  { key: 'lead_created', group: 'lead', label: 'New lead created' },
  { key: 'lead_assigned', group: 'lead', label: 'Lead assigned to me', defaultLine: true },
  { key: 'lead_status_changed', group: 'lead', label: 'Lead status changed' },
  // ── Online Sale (2026-11-27): the 1-hour first answer to an online lead ──
  { key: 'online_lead_response_due', group: 'lead', label: 'Online lead waiting for its first answer', description: 'The 1-hour target has come. Goes to the lead’s seller, or to Online Sale staff while nobody has it.', defaultLine: true },
  { key: 'online_lead_overdue', group: 'lead', label: 'Online leads unanswered past the target', description: 'An hour past the 1-hour target with no answer. Goes to managers and Online Sale staff.', defaultLine: true },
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
  // ── Gallery Appointments (4) — added after the Baseline 28 ──
  { key: 'appointment_alarm', group: 'appointment', label: 'Appointment starts in 15 minutes', description: 'An alarm so you can be ready before the customer arrives. Goes to whoever booked it and everyone assigned.', defaultLine: true },
  { key: 'appointment_assigned', group: 'appointment', label: 'Appointment booked for me', defaultLine: true },
  { key: 'appointment_changed', group: 'appointment', label: 'My appointment postponed or cancelled', defaultLine: true },
  { key: 'appointment_arrived', group: 'appointment', label: 'My customer has arrived', description: 'Someone pressed Customer arrived / Meeting started / Visit started. The visit report is waiting on My Day.', defaultLine: true },
  // ── Scheduled reminders (6) — the jobs in SmartNotificationService. Defaults reproduce what they
  //    always did (LINE, or email for the weekly report); each person can now change or stop them. ──
  { key: 'pr_due_soon', group: 'scheduled', label: 'PR due in 3 days (08:15)', defaultSystem: false, defaultLine: true },
  { key: 'pr_escalation', group: 'scheduled', label: 'PR escalation — open PRs (08:30)', defaultSystem: false, defaultLine: true },
  { key: 'five_day_alert', group: 'scheduled', label: 'Plans pending over 5 days (08:35)', description: 'One message for the whole team, listing each salesperson with plans still open after 5 days.', defaultSystem: false, defaultLine: true },
  { key: 'monthly_line_reminder', group: 'scheduled', label: "This week's plan (1st, 8th, 15th, 22nd · 08:45)", defaultSystem: false, defaultLine: true },
  { key: 'weekly_price_list', group: 'scheduled', label: 'Weekly price list (Monday 09:00)', defaultSystem: false, defaultLine: true },
  { key: 'weekly_email_alert', group: 'scheduled', label: 'Weekly pending-plans report (Monday 09:05)', defaultSystem: false, defaultEmail: true },
  // ── Agency activity from Booking (4) ──
  // Discount requests are on. The other three would be noise for most people, so their company
  // switches start Off on the Notification Center page (notification-gate/registry.ts); one switch
  // there turns them on for everyone who can open the Agency Activity page.
  { key: 'agency_discount_requested', group: 'agency', label: 'Agency requested a discount', defaultSystem: true },
  { key: 'agency_quotation_issued', group: 'agency', label: 'Agency issued a quotation', defaultSystem: true },
  { key: 'agency_pricelist_downloaded', group: 'agency', label: 'Agency downloaded a price list', defaultSystem: true },
  { key: 'agency_login', group: 'agency', label: 'Agency logged in to Booking', defaultSystem: true },
  // ── Sales support requested in Booking (2) — an agency asked its seller for help with a unit
  //    (docs/SALES_SUPPORT_REQUESTS.md). The request goes to the seller and their manager at once (LINE
  //    too); the reminder repeats every 5 minutes until somebody takes it, in-app and on the phone only,
  //    because a LINE message every 5 minutes would spend the company's monthly LINE quota. ──
  { key: 'sales_support_request', group: 'agency', label: 'Agency asked for sales support', description: 'An agency pressed Request sales support on a unit in Booking: a customer wants to buy, needs a bigger discount, or something else. Goes to the agency\'s seller and their manager, and rings.', defaultSystem: true, defaultLine: true },
  { key: 'sales_support_reminder', group: 'agency', label: 'Sales support still waiting', description: 'Every 5 minutes until somebody takes the inquiry, to the seller and their manager.', defaultSystem: true },
];

export const EVENT_KEYS = new Set(NOTIFICATION_EVENTS.map((e) => e.key));

export const GROUP_LABELS: Record<EventDef['group'], string> = {
  lead: 'Lead', task: 'Task', inventory: 'Inventory',
  construction: 'Construction', promotion: 'Promotion', training: 'Training',
  appointment: 'Appointments',
  scheduled: 'Scheduled reminders',
  agency: 'Agency (Booking)',
};
