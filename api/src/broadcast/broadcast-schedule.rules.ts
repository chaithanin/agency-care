/** When an announcement goes out, in Thai time (the server runs in UTC). Pure. */
const TH_OFFSET_MS = 7 * 60 * 60 * 1000; // Asia/Bangkok = UTC+7 (no DST)
const DAY_MS = 86_400_000;

/** Thai-local parts of a UTC instant. */
export function thaiParts(d: Date) {
  const iso = new Date(d.getTime() + TH_OFFSET_MS).toISOString();
  return {
    date: iso.slice(0, 10),                       // yyyy-mm-dd
    hhmm: iso.slice(11, 16),
    day: Number(iso.slice(8, 10)),
    dow: new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay(), // 0=Sun..6=Sat
  };
}

export interface Repeat {
  recurringFreq: string | null; recurringDay: number | null; recurringTime: string | null; recurringUntil?: Date | null;
}

export const roundTime = (b: Pick<Repeat, 'recurringTime'>) => b.recurringTime || '08:00';

/** Is this a day it repeats on? null day → default (Mon / 1st) แทนการยิงทุกวัน */
export function onRoundDay(b: Pick<Repeat, 'recurringFreq' | 'recurringDay'>, p: { day: number; dow: number }): boolean {
  switch (b.recurringFreq) {
    case 'daily': return true;
    case 'weekly': return (b.recurringDay ?? 1) === p.dow;
    case 'monthly': return (b.recurringDay ?? 1) === p.day;
    default: return false;
  }
}

/**
 * "Until" is a day, the last one it may go out on. The form saves it as that day's midnight UTC,
 * which is 07:00 in Thailand: compared with the clock, the round of the last day was skipped.
 */
export const untilFrom = (now: Date) => new Date(`${thaiParts(now).date}T00:00:00.000Z`);

/** The next time it goes out, or null when it never will. Two months ahead finds any day of the month. */
export function nextRound(b: Repeat, now: Date): Date | null {
  const until = b.recurringUntil?.toISOString().slice(0, 10);
  for (let i = 0; i < 62; i++) {
    const p = thaiParts(new Date(now.getTime() + i * DAY_MS));
    if (until && p.date > until) return null;
    const at = new Date(`${p.date}T${roundTime(b)}:00+07:00`);
    if (onRoundDay(b, p) && at > now) return at;
  }
  return null;
}
