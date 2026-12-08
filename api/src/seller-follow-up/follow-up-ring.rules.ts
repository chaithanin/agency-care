import { bangkokToday, businessDayStart, parseDayUTC, zoneOffsetMs } from '../common/day-range';
import type { FollowUpState } from './seller-follow-up.rules';

/**
 * When a follow-up rings (owner, 2026-12-08: "will be ringing long ring for the seller and he needs to
 * answer, its ringing like telephone"). Pure: no Prisma, no Nest.
 *
 *   at its time             one ring of up to a minute, and again every 5 minutes while nobody answers
 *   after 6 unanswered      it stops ringing and stays "Pending follow-up"
 *   Answer                  it never rings again
 *   Later                   10 minutes, 30 minutes or 1 hour, and the count starts again
 *   08:00 to 20:00 Bangkok  never outside: a ring that would fall at night waits for 08:00
 *   12 hours late           not rung at all: the switch was off or the server was down, and turning it
 *                           back on must not ring a week of old follow-ups at once
 *
 * Only a row of `seller_follow_ups` rings, and only the report form writes one, so work planned before
 * this existed cannot ring.
 */
export const RING = { fromHour: 8, toHour: 20, seconds: 60, againMinutes: 5, maxUnanswered: 6, tooLateHours: 12 } as const;
export const LATER_MINUTES = [10, 30, 60] as const;

const MINUTE = 60_000;
const hourOf = (at: Date) => new Date(at.getTime() + zoneOffsetMs(at)).getUTCHours();

/** Inside 08:00-20:00 Bangkok. 20:00 itself is outside. */
export const inRingHours = (at: Date): boolean => hourOf(at) >= RING.fromHour && hourOf(at) < RING.toHour;

/** The moment itself, or the next 08:00 when it falls at night. */
export function ringTime(at: Date): Date {
  if (inRingHours(at)) return at;
  const morning = new Date(businessDayStart(parseDayUTC(bangkokToday(at))!).getTime() + RING.fromHour * 60 * MINUTE);
  return hourOf(at) < RING.fromHour ? morning : new Date(morning.getTime() + 24 * 60 * MINUTE);
}

export interface RingRow {
  nextRingAt: Date | null;
  ringCount: number;
  lastRungAt?: Date | null;
  answeredAt?: Date | null;
  closedAt?: Date | null;
}

export type RingDecision =
  | { do: 'ring'; ringCount: number; nextRingAt: Date | null }
  | { do: 'wait'; nextRingAt: Date }
  | { do: 'stop' };

/**
 * What to do with a follow-up whose ring may be due. `fact` is read fresh from the activity and its
 * owner, so one that was moved, reported, cancelled or given to somebody else since is not rung.
 */
export function ringDecision(
  row: RingRow,
  fact: { state: FollowUpState; live: boolean; dueAt: Date; userId: string | null },
  now: Date,
): RingDecision {
  if (row.closedAt || row.answeredAt || !row.nextRingAt) return { do: 'stop' };
  if (!fact.live || !fact.userId || !['waiting', 'pending'].includes(fact.state)) return { do: 'stop' };
  if (now.getTime() < fact.dueAt.getTime()) return { do: 'wait', nextRingAt: ringTime(fact.dueAt) };
  if (now.getTime() < row.nextRingAt.getTime()) return { do: 'wait', nextRingAt: row.nextRingAt };
  if (now.getTime() - row.nextRingAt.getTime() > RING.tooLateHours * 60 * MINUTE) return { do: 'stop' };
  if (!inRingHours(now)) return { do: 'wait', nextRingAt: ringTime(now) };
  if (row.ringCount >= RING.maxUnanswered) return { do: 'stop' };
  const ringCount = row.ringCount + 1;
  return { do: 'ring', ringCount, nextRingAt: ringCount >= RING.maxUnanswered ? null : ringTime(new Date(now.getTime() + RING.againMinutes * MINUTE)) };
}

/** Later: quiet until then, and the count of unanswered rings starts again. */
export function laterAt(minutes: unknown, now: Date): Date | null {
  const m = Number(minutes);
  return (LATER_MINUTES as readonly number[]).includes(m) ? ringTime(new Date(now.getTime() + m * MINUTE)) : null;
}

/**
 * Is it ringing at this moment, for a page that is opened in the middle of it? `seconds` is what is left
 * of the sound: between two rings the call stays on the screen, silent.
 */
export function ringingNow(row: RingRow, now: Date): { seconds: number } | null {
  if (row.closedAt || row.answeredAt || !row.ringCount || !row.lastRungAt || !inRingHours(now)) return null;
  const since = now.getTime() - row.lastRungAt.getTime();
  if (since < 0 || since >= RING.againMinutes * MINUTE) return null;
  return { seconds: Math.max(0, Math.round(RING.seconds - since / 1000)) };
}
