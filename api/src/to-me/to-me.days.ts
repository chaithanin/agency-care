/**
 * The work's own day of a To me row (owner, 2027-01-02: "Please add here search filter for today
 * tomorrow this week this month"). He chose "the work's own day": a row is judged by the day the work
 * is for, not the day it reached you. The list then filters by it (web/src/utils/toMe.ts).
 *
 *   Content Planner item   its publish day (the day its approval is due, marketing-content.rules.ts
 *                          dueFor); else the plan day it was made for; else its design, then copy, due day
 *   task (any kind)        its due date - which is also where a PR's due date, an advertising or
 *                          material request's needed-by day and a help request's SLA day are kept
 *   leave                  its first day (its task carries no due date)
 *   unit request           its appointment, else its follow-up
 *   the rest               none (an approval request, an expense claim, a discount request, a new
 *                          agency, and every mention, tag and reply): the list goes by when it came in
 *
 * Days are YYYY-MM-DD in Bangkok. A `@db.Date` column is that day already; a moment is read in Bangkok.
 */
import type { PrismaService } from '../prisma/prisma.service';
import { LEAVE_TASK_SOURCE } from '../leave/leave-task-link.rules';
import { dayOf, isDay, publishDay } from '../marketing-content/marketing-content.rules';
import type { ToMeItem } from './to-me.rules';

/** A `@db.Date` column (a due date, a leave's first day) as its YYYY-MM-DD. */
export const dateDay = (d: Date | null | undefined): string | null => dayOf(d);

/** A moment (an appointment) as the Bangkok day it falls on. */
export const momentDay = (d: Date | null | undefined): string | null => publishDay(d);

/** A Content Planner item's day. */
export function contentDay(i: { publishAt?: Date | null; planDay?: string | null; designDueOn?: Date | null; copyDueOn?: Date | null }): string | null {
  return momentDay(i.publishAt) ?? (isDay(i.planDay) ? i.planDay : null) ?? dateDay(i.designDueOn) ?? dateDay(i.copyDueOn);
}

/** A task linked to a record: its own due date, else (a leave) the leave's first day. */
export function linkedDay(t: { sourceType: string | null; sourceId: string | null; dueDate?: Date | null }, leaveStarts: ReadonlyMap<string, string>): string | null {
  return dateDay(t.dueDate) ?? (t.sourceType === LEAVE_TASK_SOURCE && t.sourceId ? leaveStarts.get(t.sourceId) ?? null : null);
}

/** A unit request's day: its appointment, else its follow-up. */
export const unitDay = (r: { appointmentAt?: Date | null; followUpAt?: Date | null }): string | null =>
  momentDay(r.appointmentAt) ?? momentDay(r.followUpAt);

/**
 * The first day of each leave these tasks are for, in one read; nothing to read when none is a leave
 * without a due date. A read that fails leaves those rows on the day they came in, never out of the list.
 */
export async function leaveStarts(
  db: PrismaService,
  tasks: { sourceType: string | null; sourceId: string | null; dueDate?: Date | null }[],
): Promise<Map<string, string>> {
  const ids = [...new Set(tasks.filter((t) => t.sourceType === LEAVE_TASK_SOURCE && t.sourceId && !t.dueDate).map((t) => t.sourceId as string))];
  if (!ids.length) return new Map();
  const rows = await db.leaveRequest.findMany({ where: { id: { in: ids } }, select: { id: true, startDate: true } }).catch(() => []);
  const out = new Map<string, string>();
  for (const r of rows) { const d = dateDay(r.startDate); if (d) out.set(r.id, d); }
  return out;
}

const CONTENT = 'content:';

/**
 * The days of the Content Planner rows, read after the rows by their ids, so every content row gets
 * its day however it was found (the approver's own, or any other read that lists content items).
 */
export async function contentDays(db: PrismaService, items: ToMeItem[]): Promise<ToMeItem[]> {
  const ids = [...new Set(items.filter((i) => i.id.startsWith(CONTENT)).map((i) => i.id.slice(CONTENT.length)))];
  if (!ids.length) return items;
  const rows = await db.marketingContentItem.findMany({
    where: { id: { in: ids } },
    select: { id: true, publishAt: true, planDay: true, designDueOn: true, copyDueOn: true },
  });
  const day = new Map(rows.map((r) => [r.id, contentDay(r)]));
  return items.map((i) => (i.id.startsWith(CONTENT) ? { ...i, day: day.get(i.id.slice(CONTENT.length)) ?? null } : i));
}
