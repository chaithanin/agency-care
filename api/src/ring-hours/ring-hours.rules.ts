import { dayKey } from '../staff-schedule/day-off.rules';

/**
 * Ringing hours (owner, 2027-01-02: "notification ringing only between hour time from 9 to 6. Thai
 * time"). Pure: no Prisma, no Nest.
 *
 *   the window        09:00 up to 18:00 Bangkok, on the person's own working days only ("in the
 *                     working days that the staff is working according to his schedule"). 18:00 itself
 *                     is outside. The window is fixed: the start/end times on a Staff Calendar row are
 *                     not used for it.
 *   outside it        a notification is still written to the bell at once, but it makes no sound on
 *                     the open app and sends no phone push ("Hold it, ring at 09:00").
 *   the 09:00 ring    on the person's next working day, ONE notice that rings: "9 notifications while
 *                     you were away", counting the unread ones that came in since their last window
 *                     closed (at most 14 days back).
 *   task/plan times   30 minutes before and at the time set on a task or a plan, each under the same
 *                     window ("On assign + 30 min before + at the time").
 *
 * Bangkok is UTC+7 with no daylight saving; the offset is written down here so the server's own time
 * zone never matters.
 */

export const RING_HOURS = { fromHour: 9, toHour: 18 } as const;
export const BANGKOK_OFFSET_MS = 7 * 3_600_000;
/** How far back the 09:00 ring looks for what was held. */
export const HELD_LOOKBACK_DAYS = 14;
/** The reminder before the time set on a task or a plan. */
export const SOON_MINUTES = 30;
/** The notice type of the 09:00 ring; the open app rings for it (NotificationToaster RING_TYPES). */
export const HELD_DIGEST_TYPE = 'held_digest';
export const HELD_DIGEST_KEY = 'held_digest';

const DAY_MS = 86_400_000;
const MINUTE = 60_000;

/** The Bangkok calendar day of an instant, `YYYY-MM-DD`. */
export const bangkokYmd = (at: Date): string => new Date(at.getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);

/** Minutes since Bangkok midnight. */
export function bangkokMinutes(at: Date): number {
  const local = new Date(at.getTime() + BANGKOK_OFFSET_MS);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}

export const addDays = (ymd: string, n: number): string => new Date(Date.parse(`${ymd}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** `HH:mm` (or `H:mm`) as a padded `HH:mm`, or null when it is not a time of day. */
export function clockTime(value: unknown): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

/** The instant of a Bangkok wall-clock time on a Bangkok day. */
export const bangkokAt = (ymd: string, hhmm: string): Date => new Date(Date.parse(`${ymd}T${hhmm}:00.000Z`) - BANGKOK_OFFSET_MS);

const pad = (h: number) => `${String(h).padStart(2, '0')}:00`;
/** When a day's ringing window opens: 09:00 Bangkok. */
export const windowStart = (ymd: string): Date => bangkokAt(ymd, pad(RING_HOURS.fromHour));
/** When it closes: 18:00 Bangkok. */
export const windowEnd = (ymd: string): Date => bangkokAt(ymd, pad(RING_HOURS.toHour));

/** 09:00 <= Bangkok time < 18:00, by the clock alone. */
export function inRingHours(at: Date): boolean {
  const m = bangkokMinutes(at);
  return m >= RING_HOURS.fromHour * 60 && m < RING_HOURS.toHour * 60;
}

/** May a phone ring at this moment, on a day that is (or is not) the person's working day? */
export function inRingWindow(at: Date, workingDay: boolean): boolean {
  return !!workingDay && inRingHours(at);
}

export type IsWorkingDay = (ymd: string) => boolean;

/**
 * The next moment this person may be rung: now when the window is open, else 09:00 of today (before
 * 09:00 on a working day) or of their next working day. Null when none falls in `maxDays`.
 */
export function nextRingTime(now: Date, isWorkingDay: IsWorkingDay, maxDays = 31): Date | null {
  const today = bangkokYmd(now);
  if (isWorkingDay(today)) {
    if (inRingHours(now)) return now;
    if (now.getTime() < windowStart(today).getTime()) return windowStart(today);
  }
  for (let i = 1; i <= maxDays; i++) {
    const d = addDays(today, i);
    if (isWorkingDay(d)) return windowStart(d);
  }
  return null;
}

/**
 * Since when the notices of the 09:00 ring were held: the close (18:00) of the person's last working
 * day before today, at most `lookbackDays` back. Everything from then until today's 09:00 came in
 * while they could not be rung.
 */
export function heldSince(now: Date, isWorkingDay: IsWorkingDay, lookbackDays = HELD_LOOKBACK_DAYS): Date {
  const today = bangkokYmd(now);
  for (let i = 1; i <= lookbackDays; i++) {
    const d = addDays(today, -i);
    if (isWorkingDay(d)) return windowEnd(d);
  }
  return windowStart(addDays(today, -lookbackDays));
}

// ─── whose working day ─────────────────────────────────────────────────────────────────────────

/** What decides one person's working days; every date is a `@db.Date` (UTC midnight). */
export interface DaySources {
  /** Their Staff Calendar rows: `working` or `day_off`. */
  schedule: { date: Date | string; type: string }[];
  /** Their own days off (Manage Day Off, `employee_holidays`). */
  ownDaysOff: (Date | string)[];
  /** Their APPROVED leave. */
  leaves: { startDate: Date | string; endDate: Date | string }[];
  /** Company holidays (`work_calendar` with is_holiday). */
  companyHolidays: (Date | string)[];
}

/**
 * Is `ymd` a working day for this person?
 *
 *   approved leave, their own day off, a `day_off` row      not a working day
 *   a `working` row                                          a working day, even on a company holiday
 *   a company holiday                                        not a working day
 *   anything else (no schedule at all)                       a working day
 *
 * The company works every day except the holidays it lists (the Staff Calendar's rule), so a person
 * with no schedule is rung every day but those.
 */
export function workingDayLookup(s: DaySources): IsWorkingDay {
  const off = new Set<string>();
  const working = new Set<string>();
  for (const r of s.schedule ?? []) {
    const k = dayKey(r.date);
    if (!k) continue;
    if (r.type === 'day_off') off.add(k);
    else if (r.type === 'working') working.add(k);
  }
  for (const d of s.ownDaysOff ?? []) { const k = dayKey(d); if (k) off.add(k); }
  const leaves = (s.leaves ?? []).map((l) => ({ from: dayKey(l.startDate), to: dayKey(l.endDate) })).filter((l) => l.from && l.to);
  const company = new Set((s.companyHolidays ?? []).map((d) => dayKey(d)).filter(Boolean));
  return (ymd: string) => {
    if (off.has(ymd)) return false;
    if (leaves.some((l) => l.from <= ymd && ymd <= l.to)) return false;
    if (working.has(ymd)) return true;
    return !company.has(ymd);
  };
}

// ─── the 09:00 ring ────────────────────────────────────────────────────────────────────────────

/** One per person per day. The id IS the guard: a second server, or a second run, cannot write it twice. */
export const heldDigestId = (userId: string, ymd: string): string => `held-${ymd}-${userId}`;

export function heldDigestMessage(count: number, titles: string[]): { title: string; body: string } {
  const title = count === 1 ? '🔔 1 notification while you were away' : `🔔 ${count} notifications while you were away`;
  const shown = titles.slice(0, 3).map((t) => `• ${t}`);
  const more = count > shown.length ? [`… and ${count - shown.length} more`] : [];
  return {
    title,
    body: [...shown, ...more, 'They came in outside ringing hours (09:00–18:00 on your working days). Open the bell to see them.'].join('\n'),
  };
}

// ─── 30 minutes before, and at the time ────────────────────────────────────────────────────────

export type TimeStep = 'soon' | 'now';

/**
 * Which reminder a task or plan due at `dueAt` is owed at `now`:
 *
 *   soon   due within the next 30 minutes, and it existed 30 minutes before its time - a plan made
 *          ten minutes before its time was rung when it was given, and "in 30 minutes" would be wrong
 *   now    its time has come, and it existed then
 *
 * The job runs every five minutes, so a run that was missed is made up by the next one.
 */
export function timeStep(dueAt: Date, now: Date, createdAt?: Date | null): TimeStep | null {
  const due = dueAt.getTime();
  if (!Number.isFinite(due)) return null;
  const made = createdAt ? createdAt.getTime() : Number.NEGATIVE_INFINITY;
  const left = due - now.getTime();
  if (left <= 0) return made <= due ? 'now' : null;
  if (left <= SOON_MINUTES * MINUTE) return made <= due - SOON_MINUTES * MINUTE ? 'soon' : null;
  return null;
}

/** Whole minutes left until `dueAt`, at least 1. */
export const minutesLeft = (dueAt: Date, now: Date): number => Math.max(1, Math.round((dueAt.getTime() - now.getTime()) / MINUTE));

/**
 * The id of one reminder notice: which step, of which task or plan, at which day and time, for whom.
 * Written as the notice's own id, it is the guard against ringing it twice; a task or plan moved to
 * another time gets new ids, so it is reminded again at the new time.
 */
export function timeNoticeId(step: TimeStep, kind: 'task' | 'plan', id: string, ymd: string, hhmm: string, userId: string): string {
  return `ring-${step}-${kind}-${id}-${ymd}T${hhmm.replace(':', '')}-${userId}`;
}
