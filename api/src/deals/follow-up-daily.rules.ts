import { bangkokToday, zoneOffsetMs } from '../common/day-range';
import { PLAN_DAYS, dayOfPlan } from './online-follow-up.rules';

/**
 * The seller's daily follow-up list (owner, 2026-12-09, 53.jpg: "the seller gets a daily reminder").
 *
 * One in-app message each morning, Bangkok time, to each seller who has something to do: the deals
 * whose Next follow-up is today, the ones already overdue, and the online customers still in their
 * 3-day follow-up (online-follow-up.rules.ts). A seller with nothing gets nothing. On or off, and the
 * time, are the notification's own setting on the Notification Center page. Pure.
 */

export const DAILY_KEY = 'follow_up_daily';
export const DEFAULT_TIME = '08:10';
/** How long after the set time the job may still send, so a tick every 10 minutes never misses it. */
export const SEND_WINDOW_MIN = 30;
/** Names listed in one line before "and N more". */
export const NAMES_SHOWN = 5;

/** Is it the set time, or up to SEND_WINDOW_MIN minutes after it, in Bangkok? */
export function dueToSend(now: Date, time: string, windowMin = SEND_WINDOW_MIN): boolean {
  const [h, m] = time.split(':').map(Number);
  const local = new Date(now.getTime() + zoneOffsetMs(now));
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  const at = h * 60 + m;
  return minutes >= at && minutes < at + windowMin;
}

export interface DailyDeal { id: string; saleId: string | null; customerName: string | null; bookingNo: string | null; nextFollowUpAt: Date | null }
export interface SellerDay {
  userId: string;
  today: string[];
  overdue: string[];
  plan: { name: string; day: number }[];
}

const nameOf = (d: DailyDeal) => d.customerName?.trim() || d.bookingNo || 'a deal with no name';

/**
 * Each seller's list. A deal in its 3-day plan is listed there, with its day, and not again under
 * today or overdue. A plan counts only while the deal is still with the seller it was started for.
 */
export function sellerDays(deals: DailyDeal[], plans: Map<string, { start: string; sellerId: string | null }>, now: Date): SellerDay[] {
  const today = bangkokToday(now);
  const by = new Map<string, SellerDay>();
  const of = (userId: string) => {
    let s = by.get(userId);
    if (!s) by.set(userId, (s = { userId, today: [], overdue: [], plan: [] }));
    return s;
  };
  for (const d of deals) {
    if (!d.saleId) continue;
    const p = plans.get(d.id);
    const day = p && (!p.sellerId || p.sellerId === d.saleId) ? dayOfPlan(p.start, today) : null;
    if (day) { of(d.saleId).plan.push({ name: nameOf(d), day }); continue; }
    if (!d.nextFollowUpAt) continue;
    const on = bangkokToday(d.nextFollowUpAt);
    if (on === today) of(d.saleId).today.push(nameOf(d));
    else if (on < today) of(d.saleId).overdue.push(nameOf(d));
  }
  return [...by.values()].filter((s) => s.today.length || s.overdue.length || s.plan.length);
}

const names = (list: string[]) => (list.length > NAMES_SHOWN ? `${list.slice(0, NAMES_SHOWN).join(', ')} and ${list.length - NAMES_SHOWN} more` : list.join(', '));

/** The message. */
export function sellerDayText(s: SellerDay): { title: string; body: string } {
  const lines = [
    ...(s.today.length ? [`Today: ${s.today.length} — ${names(s.today)}`] : []),
    ...(s.overdue.length ? [`Overdue: ${s.overdue.length} — ${names(s.overdue)}`] : []),
    ...(s.plan.length ? [`Online ${PLAN_DAYS}-day follow-up: ${names(s.plan.map((p) => `${p.name} (day ${p.day} of ${PLAN_DAYS})`))}`] : []),
  ];
  const total = s.today.length + s.overdue.length + s.plan.length;
  return { title: `📋 Your follow-ups today (${total})`, body: lines.join('\n') };
}
