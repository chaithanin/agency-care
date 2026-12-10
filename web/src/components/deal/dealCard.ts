/**
 * What a deal's card on the Leads board and the Online Pipeline says (owner, 2026-12-10: 51.jpg, 58.jpg,
 * 62.jpg). The facts come ready from the server (api/src/deals: card-follow-up, last-activity,
 * lead-source, journey); here they become words. A `.ts` file, so the api suite can test it.
 */
import { formatDate } from '../../utils/format';
import { businessToday, businessYmd, shiftYmd } from '../../utils/today';
import type { Channel } from '../../utils/inbox';

export interface CardFollowUp {
  at: string;
  source: 'deal' | 'customer' | 'visit' | 'seller';
  from: string;
  overdue: boolean;
  lateDays: number | null;
  lateHours: number | null;
}
export interface CardLastActivity { at: string; kind: string; label: string }
export interface CardLeadSource {
  mode: 'manual' | 'auto' | 'import';
  modeLabel: string;
  origin: string;
  originLabel: string;
  channel: string | null;
}
export interface CardJourney { key: string; label: string; detail: string | null }

/** "Show deals by" - one meaning each, the same on the board and its report (api/src/deals/board-dates.rules.ts). */
export const DEAL_DATE_OPTIONS: { value: string; label: string; hint: string }[] = [
  { value: '', label: 'Any date', hint: 'The customer came in, the deal was added, moved stage or was worked on in these dates' },
  { value: 'created', label: 'Customer came in', hint: 'The customer was created in these dates' },
  { value: 'added', label: 'Added to the board', hint: 'The deal was made in these dates - the card\'s "Added"' },
  { value: 'activity', label: 'Worked on', hint: 'Somebody edited it, reported, added a note, a visit, a call or a follow-up in these dates' },
  { value: 'stage', label: 'Stage changed', hint: 'The deal last moved stage in these dates' },
  { value: 'expected', label: 'Hold ends', hint: 'The hold ends ("Hold until") in these dates' },
];

/** 'Today' or 'Yesterday' for a moment in those Bangkok days; null for any other day. */
export function recentDay(iso: string | null | undefined, now: Date = new Date()): 'Today' | 'Yesterday' | null {
  if (!iso) return null;
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  const day = businessYmd(t);
  const today = businessToday(now);
  if (day === today) return 'Today';
  if (day === shiftYmd(today, -1)) return 'Yesterday';
  return null;
}

// a time alone: `toLocaleDateString` (formatDate) would add the day it was not asked for
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Bangkok' });

/** "Today, 14:30", "Yesterday, 09:05", else "08 Dec, 14:30" - Bangkok time. */
export function whenText(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const word = recentDay(iso, now);
  if (word) return `${word}, ${time(iso)}`;
  return formatDate(iso, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Bangkok' });
}

/** "3 days late", "5 hours late", "Late" (under an hour), from what the server counted. */
export function lateWords(f: Pick<CardFollowUp, 'overdue' | 'lateDays' | 'lateHours'>): string | null {
  if (!f.overdue) return null;
  if (f.lateDays && f.lateDays >= 1) return `${f.lateDays} day${f.lateDays === 1 ? '' : 's'} late`;
  if (f.lateHours && f.lateHours >= 1) return `${f.lateHours} hour${f.lateHours === 1 ? '' : 's'} late`;
  return 'Late';
}

/** "Due today, 14:00", "Due tomorrow, 10:00", "Due 12 Dec, 10:00" for a follow-up still to come. */
export function dueWords(f: Pick<CardFollowUp, 'at' | 'overdue'>, now: Date = new Date()): string | null {
  if (f.overdue) return null;
  const day = businessYmd(new Date(f.at));
  const today = businessToday(now);
  if (day === today) return `Due today, ${time(f.at)}`;
  if (day === shiftYmd(today, 1)) return `Due tomorrow, ${time(f.at)}`;
  return `Due ${formatDate(f.at, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Bangkok' })}`;
}

/** A customer's `onlineChannel` as the Inbox's channel, for its icon. Null when it has none of its own. */
export function inboxChannelOf(channel: string | null | undefined): Channel | null {
  switch (channel) {
    case 'facebook': return 'facebook';
    case 'instagram': return 'instagram';
    case 'whatsapp': return 'whatsapp';
    case 'line': case 'line_official': return 'line';
    case 'tiktok': return 'tiktok';
    case 'telegram': return 'telegram';
    default: return null;
  }
}
