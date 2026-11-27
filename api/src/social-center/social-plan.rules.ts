/**
 * Social Center calendar, reminders and repeating schedules (2026-11-27, phase 4). Pure rules.
 * Every day and time here is Bangkok's: the team works in Pattaya.
 */

const BKK_OFFSET_MS = 7 * 3_600_000;

/** A moment → its Bangkok date (YYYY-MM-DD), weekday (0 = Sunday) and HH:MM. */
export function bangkok(at: Date | number) {
  const d = new Date((typeof at === 'number' ? at : at.getTime()) + BKK_OFFSET_MS);
  const iso = d.toISOString();
  return { day: iso.slice(0, 10), weekday: d.getUTCDay(), time: iso.slice(11, 16) };
}

/** The start of a Bangkok day as a moment. */
export const bangkokStart = (day: string) => new Date(`${day}T00:00:00+07:00`);

/** A repeating schedule: weekdays 0-6 (Sunday = 0) and a HH:MM time, both Bangkok. */
export function cleanSchedule(raw: unknown): { value: { name: string; weekdays: number[]; time: string } | null; problems: string[] } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const p: string[] = [];
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 120) : '';
  if (!name) p.push('Name the schedule');
  const weekdays = Array.isArray(r.weekdays) ? [...new Set(r.weekdays.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort() : [];
  if (!weekdays.length) p.push('Choose at least one day of the week');
  const time = typeof r.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) ? r.time : '';
  if (!time) p.push('Choose a time (HH:MM)');
  return p.length ? { value: null, problems: p } : { value: { name, weekdays, time }, problems: [] };
}

/** Is a schedule due now: today is one of its days, its time has come, and it has not run today. */
export function scheduleDue(s: { weekdays: number[]; time: string; lastRunOn: string | null; active: boolean }, now = Date.now()): string | null {
  if (!s.active) return null;
  const b = bangkok(now);
  if (!s.weekdays.includes(b.weekday) || b.time < s.time || s.lastRunOn === b.day) return null;
  return b.day;
}

/** The days a schedule runs on between two Bangkok days, for the calendar. */
export function occurrences(s: { weekdays: number[]; time: string; active: boolean }, from: string, to: string): string[] {
  if (!s.active) return [];
  const out: string[] = [];
  for (let t = bangkokStart(from).getTime(); t <= bangkokStart(to).getTime() && out.length < 400; t += 86_400_000) {
    const b = bangkok(t);
    if (s.weekdays.includes(b.weekday)) out.push(`${b.day}T${s.time}`);
  }
  return out;
}

/** A reminder goes once, in the hour before the intended time, for a task nobody has finished. */
export const REMIND_BEFORE_MS = 60 * 60_000;
export function needsReminder(t: { status: string; intendedAt: Date | null; remindedAt: Date | null }, now = Date.now()): boolean {
  if (!t.intendedAt || t.remindedAt || !['ready', 'in_progress'].includes(t.status)) return false;
  const ms = t.intendedAt.getTime() - now;
  return ms <= REMIND_BEFORE_MS && ms > -REMIND_BEFORE_MS;
}

export const isOverdue = (t: { status: string; intendedAt: Date | null }, now = Date.now()) =>
  !!t.intendedAt && ['ready', 'in_progress'].includes(t.status) && t.intendedAt.getTime() < now;

/** A date range from the page: YYYY-MM-DD both, at most a year, the end not before the start. */
export function rangeOf(from: unknown, to: unknown, fallbackDays = 30, now = Date.now()) {
  const ok = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
  const today = bangkok(now).day;
  let f = ok(from) ? String(from) : bangkok(now - (fallbackDays - 1) * 86_400_000).day;
  let t = ok(to) ? String(to) : today;
  if (t < f) [f, t] = [t, f];
  if (bangkokStart(t).getTime() - bangkokStart(f).getTime() > 366 * 86_400_000) f = bangkok(bangkokStart(t).getTime() - 365 * 86_400_000).day;
  return { from: f, to: t, start: bangkokStart(f), end: new Date(bangkokStart(t).getTime() + 86_400_000 - 1) };
}
