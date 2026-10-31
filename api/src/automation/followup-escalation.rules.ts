/**
 * Which overdue follow-ups get escalated, and when (WF6/WF13).
 *
 * ── What was wrong ───────────────────────────────────────────────────────────
 *
 * The job tested `days === 1`, `days === 3`, `days === 5`, `days === 7`. A lead overdue by two
 * days, or four, or nine, or four hundred, matched nothing and was escalated never. From
 * production logs, fourteen consecutive days:
 *
 *     2026-10-31  escalateOverdue: 1272 overdue, 0 escalations sent
 *     2026-10-30  escalateOverdue: 1272 overdue, 0 escalations sent
 *     ...
 *     2026-10-19  escalateOverdue: 1036 overdue, 0 escalations sent
 *     2026-10-18  escalateOverdue: 1036 overdue, 0 escalations sent
 *
 * Fourteen runs, 1036 then 1272 leads found, not one escalation in any of them. The switch is ON
 * (the job returns before its log line when the switch is off, so the lines above are themselves
 * the proof it is enabled), the query returns rows, and the loop produces nothing. The feature has
 * never done anything for these leads.
 *
 * Equality is the whole defect, and it has a second edge the count hides: a lead's threshold day
 * is its ONE chance. If the job did not run that morning — a deploy restart, an outage, the switch
 * briefly off — the day passes and that threshold is gone for the life of the lead. So even a lead
 * that behaves perfectly can be silently skipped.
 *
 * ── The rule now ─────────────────────────────────────────────────────────────
 *
 * A lead escalates at the highest threshold it has REACHED, once per threshold. What has already
 * been sent is written on the lead, so "once" survives a missed day instead of depending on it,
 * and a lead that sat at four days overdue is not ignored until it happens to land on five.
 *
 * Nothing repeats: a lead parked past seven days is escalated once and then stays quiet. Escalating
 * 1272 leads every morning would be a worse bug than the silence, because a manager cannot act on
 * 1272 notifications and would stop reading them.
 */

/** The thresholds, as the notification registry describes them to the owner: 1 / 3 / 5 / 7 days. */
export const ESCALATION_DAYS = [1, 3, 5, 7] as const;

/** Above this, a lead is past every threshold — reported separately so "0 sent" is explainable. */
export const LAST_ESCALATION_DAY = ESCALATION_DAYS[ESCALATION_DAYS.length - 1];

/**
 * Whole days between the start of today and the follow-up that was missed.
 *
 * `startOfToday` is supplied by the caller, which is also where the zone is decided. The job has
 * always used the server's midnight — UTC on Cloud Run, seven hours behind the Bangkok day the
 * rest of this product counts in — so a lead can sit on a threshold a day later than a person
 * reading the screen would say. That is left exactly as it was: it shifts WHICH morning a lead
 * escalates by one, while the bug this file fixes is that it never escalated at all. Changing both
 * at once would make neither attributable. See common/day-range.ts for the wider question.
 */
export function daysOverdue(nextFollowUpAt: Date, startOfToday: Date): number {
  const diff = startOfToday.getTime() - nextFollowUpAt.getTime();
  if (!Number.isFinite(diff)) return 0;
  return Math.floor(diff / 86_400_000);
}

/** The highest threshold `days` has reached, or 0 when it has reached none. */
export function thresholdReached(days: number): number {
  let reached = 0;
  for (const d of ESCALATION_DAYS) if (days >= d) reached = d;
  return reached;
}

/**
 * What this lead has already been escalated for, or null — ignoring a level recorded against a
 * DIFFERENT follow-up date.
 *
 * This is what keeps the stored level from going stale, and it replaced my first version, which
 * stored the level alone. A lead escalated at seven days, given a new follow-up date and missed
 * again by one, would have come back with `7` still recorded and been silent for ever: the fix
 * would have introduced a quieter copy of the bug it was fixing. Clearing the level wherever the
 * date is written was the alternative — three writers today, and the fourth would forget.
 *
 * So the level is recorded WITH the date it refers to, and a date that has moved voids it. No
 * writer has to know this field exists.
 */
export function alreadyEscalatedLevel(lead: {
  nextFollowUpAt: Date | string | null;
  followupEscalatedDays: number | null;
  followupEscalatedFor: Date | string | null;
}): number | null {
  if (lead.followupEscalatedDays == null || !lead.followupEscalatedFor || !lead.nextFollowUpAt) return null;
  const forTime = new Date(lead.followupEscalatedFor).getTime();
  const dueTime = new Date(lead.nextFollowUpAt).getTime();
  if (!Number.isFinite(forTime) || !Number.isFinite(dueTime) || forTime !== dueTime) return null;
  return lead.followupEscalatedDays;
}

/**
 * The threshold to escalate now, or null for nothing to do.
 *
 * `alreadySent` is the highest threshold this lead has been escalated for — null for a lead that
 * never has, and null again once its follow-up date has moved (see `alreadyEscalatedLevel`).
 */
export function nextEscalation(days: number, alreadySent: number | null | undefined): number | null {
  const reached = thresholdReached(days);
  if (!reached) return null;
  return reached > (alreadySent ?? 0) ? reached : null;
}

/** How many overdue leads sit at each threshold, so a run of zeros can be read. */
export function overdueByThreshold(daysList: number[]): Record<string, number> {
  const out: Record<string, number> = { none: 0 };
  for (const d of ESCALATION_DAYS) out[`${d}d`] = 0;
  out[`${LAST_ESCALATION_DAY}d+`] = 0;
  for (const days of daysList) {
    const reached = thresholdReached(days);
    if (!reached) out.none += 1;
    else if (days > LAST_ESCALATION_DAY) out[`${LAST_ESCALATION_DAY}d+`] += 1;
    else out[`${reached}d`] += 1;
  }
  return out;
}

/** The distribution as one log-line fragment. */
export function describeOverdue(daysList: number[]): string {
  const t = overdueByThreshold(daysList);
  return Object.entries(t).map(([k, v]) => `${k}:${v}`).join(' ');
}
