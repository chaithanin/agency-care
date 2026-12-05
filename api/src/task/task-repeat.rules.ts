/**
 * A task that repeats, and the time of day it is for (owner, 2026-12-05: "add option to mark as
 * recurring task ... daily, weekly, or the days we choose, and the time").
 *
 * A repeating task is stored as one task per day it falls on - the way the Tasks page already
 * makes them - so each day can be done, moved or cancelled on its own, and each one is on the
 * calendar, Sale Plan and Agency Matrix of everybody on it without those screens learning a rule.
 *
 * The time is a wall-clock time in Bangkok ("HH:mm"), not an instant: "09:30 every Monday" stays
 * 09:30 whatever the server's zone. At that time the people on the task are rung (task.service).
 */

export type RepeatFreq = 'daily' | 'weekly' | 'days';
export interface RepeatRule {
  freq: RepeatFreq;
  /** For 'days': the weekdays it falls on, 0 = Sunday ... 6 = Saturday. */
  days?: number[];
  /** The last day it may fall on, YYYY-MM-DD, inclusive. */
  until: string;
}

/** The most copies one request may make: a year of weekdays. More is a mistake, not a plan. */
export const MAX_REPEATS = 260;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const utcDay = (key: string) => new Date(`${key}T00:00:00.000Z`);
const keyOf = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Every day a repeating task falls on, from `first` to `rule.until`, as YYYY-MM-DD. Throws a plain
 * message for a rule that cannot be meant: no last day, a last day before the first, no weekday
 * chosen, or more than MAX_REPEATS days.
 */
export function repeatDates(first: string, rule: RepeatRule): string[] {
  if (!DAY.test(first)) throw new Error('Choose the first day');
  if (!rule || !DAY.test(rule.until ?? '')) throw new Error('Choose until when it repeats');
  if (rule.until < first) throw new Error('The last day is before the first');
  const days = rule.freq === 'days' ? [...new Set((rule.days ?? []).map(Number).filter((d) => d >= 0 && d <= 6))] : [];
  if (rule.freq === 'days' && !days.length) throw new Error('Choose at least one day of the week');
  const start = utcDay(first);
  const end = utcDay(rule.until);
  const out: string[] = [];
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const ok = rule.freq === 'daily'
      || (rule.freq === 'weekly' && d.getUTCDay() === start.getUTCDay())
      || (rule.freq === 'days' && days.includes(d.getUTCDay()));
    if (!ok) continue;
    out.push(keyOf(d));
    if (out.length > MAX_REPEATS) throw new Error(`That is more than ${MAX_REPEATS} tasks - choose an earlier last day`);
  }
  return out;
}

/** "9:5", "09:05", "0905" → "09:05"; anything that is not a time of day → null. */
export function normaliseTime(v: unknown): string | null {
  const s = String(v ?? '').trim();
  const m = /^(\d{1,2}):?(\d{2})$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** Bangkok wall-clock "HH:mm" of an instant. */
export function bangkokTime(at: Date = new Date()): string {
  return at.toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false });
}

/** Words for the rule, for the notification and the task page: "every Mon, Wed until 2026-12-31". */
export function describeRepeat(rule: RepeatRule, count: number): string {
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const how = rule.freq === 'daily' ? 'every day'
    : rule.freq === 'weekly' ? 'every week'
      : `every ${[...new Set(rule.days ?? [])].sort().map((d) => names[d]).join(', ')}`;
  return `${how} until ${rule.until}, ${count} time${count === 1 ? '' : 's'}`;
}
