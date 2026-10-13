/**
 * What a day off actually stops (AC-07).
 *
 * The schedule already existed: `StaffSchedule` rows with `type: 'day_off'`, a page to manage them,
 * and a manager-only API to write them. What did not exist was any consequence. Work could still be
 * assigned to somebody on leave, and the morning reminders still went out to them.
 *
 * ── Two halves, with very different risk ──────────────────────────────────────
 *
 * BLOCKING an assignment is safe to get slightly wrong: the person doing it sees a message and can
 * act on it. So the block is applied wherever a plan is created for a date.
 *
 * SILENCING a notification is NOT safe to get wrong, because nobody sees what did not arrive. So
 * silencing is an explicit allow-list that defaults to sending. A notification is only silenced
 * when somebody decided it should be.
 */

/** A day-off row, as the rules need to see it. */
export type ScheduleRow = { employeeId: string; date: Date | string; type: string };

/** `YYYY-MM-DD` in UTC, which is how `StaffSchedule.date` is stored (`@db.Date`). */
export function dayKey(d: Date | string): string {
  const v = d instanceof Date ? d : new Date(d);
  return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
}

/**
 * Index the rows so one query answers every date.
 *
 * `type` is compared exactly: anything that is not `day_off` - a `working` row, or some value a
 * later feature adds - is NOT a day off. Treating an unknown type as leave would block real work.
 */
export function dayOffIndex(rows: ScheduleRow[]): Set<string> {
  const out = new Set<string>();
  for (const r of rows ?? []) {
    if (r?.type !== 'day_off') continue;
    const key = dayKey(r.date);
    if (key) out.add(`${r.employeeId}|${key}`);
  }
  return out;
}

export function isOffOn(index: Set<string>, employeeId: string, date: Date | string): boolean {
  const key = dayKey(date);
  return !!key && index.has(`${employeeId}|${key}`);
}

/**
 * The message a person gets when the block stops them (AC-07: "block the action and show a clear
 * error explaining that the employee is off").
 *
 * It names the person and the date, because the one doing the assigning is usually looking at a
 * list of several people and several dates - "this employee is off" would leave them guessing which.
 */
export function dayOffError(name: string, dates: string[]): string {
  const who = name?.trim() || 'That employee';
  const unique = [...new Set(dates.filter(Boolean))].sort();
  if (unique.length === 0) return `${who} is on a day off, so work cannot be assigned.`;
  if (unique.length === 1) return `${who} is on a day off on ${unique[0]}, so work cannot be assigned for that date.`;
  const shown = unique.slice(0, 5).join(', ');
  const more = unique.length > 5 ? ` and ${unique.length - 5} more` : '';
  return `${who} is on a day off on ${shown}${more}, so work cannot be assigned for those dates.`;
}

/**
 * Which notifications a day off silences.
 *
 * ONLY reminders about the person's OWN day of work. The list is deliberately short and explicit,
 * and anything not on it still sends.
 *
 * What is deliberately NOT here, and why:
 *
 *  - Manager escalations (`dpc_l2`, `dpc_l3`, `plan_escalation`, `visit_escalate`, `visit_sla`,
 *    `five_day_alert`, `team_no_checkin`, `notif_summary`, `followup_escalation`). These are about
 *    OTHER PEOPLE. Silencing them because the manager is off would hide a problem with staff who
 *    are working - the opposite of the intent.
 *  - `appointment_alarm` and `confirm_appointment`. If an appointment somehow exists on a day off,
 *    the alarm is the one thing that stops a customer being stood up. The block above is what
 *    should prevent that appointment; swallowing its alarm as well would turn one mistake into two.
 *  - Anything a person pressed send on just now. Those are `manual` in the registry and never pass
 *    through this check.
 */
export const DAY_OFF_SILENT_KEYS = [
  'daily_brief',            // 08:00 "today you have N tasks"
  'midday',                 // 12:00 pending tasks
  'afternoon',              // 16:00 remaining tasks
  'evening',                // 18:00 end-of-day summary
  'dpc_l1',                 // 07:30 "you are below minimum activities today"
  'plan_reminder',          // 17:00 plan for tomorrow
  'visit_no_plan',          // 09:00 "no plan today"
  'notif_daily',            // 08:00 daily nudge
  'notif_tomorrow',         // 19:00 "plan tomorrow"
  'notif_underplanned',     // 19:30 "tomorrow looks thin"
  'focus_agencies',         // 09:00 focus list for today
  'daily_reminders',        // 08:00 owner's own reminders
  'followup_reminders',     // the day's follow-up nudges
  'task_overdue_daily',     // 09:00 / 14:00 your overdue tasks
  'visit_overdue_nudge',    // every 10 min, your own overdue visit
  'deal_digest',            // 08:05 your own deals
] as const;

export function silencedOnDayOff(key: string): boolean {
  return (DAY_OFF_SILENT_KEYS as readonly string[]).includes(key);
}
