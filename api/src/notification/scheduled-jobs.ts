/**
 * The six scheduled messages that used to run with no switch at all — now each has one on the
 * Notification Center page (company-wide on/off), and each person can choose for themselves in
 * Notification Settings → Scheduled reminders (LINE / In-app / Email).
 *
 * The keys are shared by three places, so they live here:
 *   · notification_settings  — the company-wide switch (seeded at boot, read with notifEnabled());
 *   · the Notification Center catalog (notification.controller.ts);
 *   · the per-person events (notification-outbox/events.ts, group "scheduled").
 */

export const SCHEDULED_JOB_KEYS = {
  prDueSoon: 'pr_due_soon',
  prEscalation: 'pr_escalation',
  fiveDayAlert: 'five_day_alert',
  monthlyLineReminder: 'monthly_line_reminder',
  weeklyPriceList: 'weekly_price_list',
  weeklyEmailAlert: 'weekly_email_alert',
} as const;
export type ScheduledJobKey = (typeof SCHEDULED_JOB_KEYS)[keyof typeof SCHEDULED_JOB_KEYS];

/** [key, label, cron] — the rows seeded into notification_settings (switch on, as they have always run). */
export const SCHEDULED_JOB_SEED: [ScheduledJobKey, string, string, boolean][] = [
  ['pr_due_soon', 'PR Due in 3 Days', '15 8 * * 1-6', true],
  ['pr_escalation', 'PR Escalation', '30 8 * * 1-6', true],
  ['five_day_alert', '5-Day Plan Alert', '35 8 * * 1-6', true],
  ['monthly_line_reminder', 'Monthly LINE Reminder', '45 8 1,8,15,22 * *', true],
  ['weekly_price_list', 'Weekly Price List', '0 9 * * 1', true],
  ['weekly_email_alert', 'Weekly Pending-Plans Email', '5 9 * * 1', false],
];

export interface PendingPlan {
  employeeId: string;
  employeeName: string;
  planDate: Date;
}

export interface FiveDayGroup { employeeId: string; name: string; count: number; oldest: Date }

/** Plans pending over 5 days, one line per salesperson — most plans first, then the oldest. */
export function groupPendingPlans(plans: PendingPlan[]): FiveDayGroup[] {
  const by = new Map<string, FiveDayGroup>();
  for (const p of plans) {
    const g = by.get(p.employeeId) ?? { employeeId: p.employeeId, name: p.employeeName, count: 0, oldest: p.planDate };
    g.count++;
    if (p.planDate < g.oldest) g.oldest = p.planDate;
    by.set(p.employeeId, g);
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.oldest.getTime() - b.oldest.getTime());
}

export const FIVE_DAY_MAX_LINES = 15;

/** Who the 5-Day Plan Alert goes to. Each can still turn it off for themselves in Notification Settings. */
export const FIVE_DAY_ALERT_ROLES: ('manager' | 'admin' | 'super_admin' | 'closer')[] = ['manager', 'admin', 'super_admin', 'closer'];

/**
 * ONE message per manager for the whole team (it used to be one message per salesperson, so a
 * manager with five salespeople behind got five near-identical LINE messages every morning).
 */
export function fiveDayDigest(groups: FiveDayGroup[], appUrl: string): { title: string; text: string } {
  const total = groups.reduce((s, g) => s + g.count, 0);
  const title = `⚠️ Plans pending over 5 days — ${groups.length} ${groups.length === 1 ? 'salesperson' : 'salespeople'}, ${total} plan${total === 1 ? '' : 's'}`;
  const lines = groups.slice(0, FIVE_DAY_MAX_LINES).map((g) => `• ${g.name} — ${g.count} (oldest ${g.oldest.toISOString().slice(0, 10)})`);
  const more = groups.length > FIVE_DAY_MAX_LINES ? [`…and ${groups.length - FIVE_DAY_MAX_LINES} more`] : [];
  return { title, text: [title, ...lines, ...more, `👉 ${appUrl}/plans`].join('\n') };
}
