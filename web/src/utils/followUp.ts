import { NEXT_ACTION_LABELS } from './nextActions';
import { businessToday, shiftYmd } from './today';
import { formatDate } from './format';

/**
 * The follow-up a report ends with (owner, 2026-12-08). The server decides: its rules are
 * api/src/seller-follow-up/seller-follow-up.rules.ts. These say the same things before the button is
 * pressed, so the seller is not refused after writing the report.
 */

export type FollowUpState = 'waiting' | 'pending' | 'done' | 'postponed' | 'cancelled';

export interface FollowUpView {
  id: string;
  action: string | null;
  label: string;
  who: string;
  /** Bangkok day (yyyy-mm-dd) and time (hh:mm), as the seller chose them. */
  date: string;
  time: string;
  state: FollowUpState;
  planId: string | null;
  taskId: string | null;
}

/** What the form holds and sends. */
export interface FollowUpForm { type: string; date: string; time: string }

export const tomorrow = (now: Date = new Date()) => shiftYmd(businessToday(now), 1);

/** A new form: tomorrow, and the time left open because it has to be chosen. */
export const newFollowUp = (now: Date = new Date()): FollowUpForm => ({ type: '', date: tomorrow(now), time: '' });

/** The form as it was saved, or a new one. */
export const followUpFormOf = (saved: FollowUpView | null | undefined, now: Date = new Date()): FollowUpForm =>
  (saved ? { type: saved.action ?? 'other', date: saved.date, time: saved.time } : newFollowUp(now));

const same = (f: FollowUpForm, saved?: FollowUpView | null) =>
  !!saved && f.type === (saved.action ?? 'other') && f.date === saved.date && f.time === saved.time;

/** Still to fill in, in the words of the form's labels. An unchanged saved follow-up is complete, whatever its date. */
export function followUpMissing(f: FollowUpForm, saved?: FollowUpView | null, now: Date = new Date()): string[] {
  if (same(f, saved)) return [];
  return [
    ...(NEXT_ACTION_LABELS[f.type] ? [] : ['Next step']),
    ...(f.date && f.date > businessToday(now) ? [] : ['Follow-up date (from tomorrow)']),
    ...(/^\d{2}:\d{2}$/.test(f.time) ? [] : ['Follow-up time']),
  ];
}

/** "9 Dec 2026, 14:30" */
export const followUpWhen = (f: Pick<FollowUpView, 'date' | 'time'>) => `${formatDate(`${f.date}T00:00:00`)}, ${f.time}`;

/** The word beside a follow-up. Red for one whose time has come with no report written on it. */
export const FOLLOW_UP_STATE: Record<FollowUpState, { label: string; color: 'default' | 'primary' | 'success' | 'error' }> = {
  waiting: { label: 'Planned', color: 'primary' },
  pending: { label: 'Pending follow-up', color: 'error' },
  done: { label: 'Done', color: 'success' },
  postponed: { label: 'Postponed', color: 'default' },
  cancelled: { label: 'Cancelled', color: 'default' },
};
