/**
 * The reports and the history at the top of a deal, as the page needs them. The words come ready from
 * the server (api/src/deals/deal-activity.rules.ts); here is what is picked out of them. A `.ts` file,
 * so the api suite can test it.
 */
import { formatDateTime } from '../../utils/format';
import { textMatches } from '../../utils/textMatch';

export type ActivityType = 'report' | 'stage' | 'change' | 'record' | 'edits';
export interface ActivityEntry {
  id: string; type: ActivityType; title: string; lines: string[]; text: string | null; at: string;
  byId: string | null; byName: string | null; byPhoto: string | null;
  /** A run of edits: the first of them. */
  since?: string;
  /** An office visit's photos (public links). */
  photos?: string[];
  /** A customer's private photo, fetched with the viewer's login. */
  photoRecordId?: string;
}
export interface DealActivityData {
  entries: ActivityEntry[]; reports: number;
  /** A source was longer than one answer carries. */
  cut: boolean;
  /** Sources that could not be read. */
  missing: string[];
  late: { followUpDays: number | null; holdDays: number | null };
  units: string[];
}

export type HistoryShow = 'all' | 'reports' | 'changes';
export const HISTORY_SHOWS: { key: HistoryShow; label: string }[] = [
  { key: 'all', label: 'Everything' }, { key: 'reports', label: 'Reports' }, { key: 'changes', label: 'Moves and changes' },
];

/** Every word typed, anywhere in what the entry shows: its title, its text, who and when. */
export function findActivity(entries: ActivityEntry[], query: string, show: HistoryShow): ActivityEntry[] {
  return entries.filter((e) => (show === 'all' || (show === 'reports') === (e.type === 'report'))
    && textMatches([e.title, ...e.lines, e.text, e.byName, formatDateTime(e.at)], query));
}

export const lastReportOf = (entries: ActivityEntry[]) => entries.find((e) => e.type === 'report') ?? null;

/** "Late by 3 days". A follow-up missed this morning is late by less than a day. */
export const lateText = (days: number) => (days < 1 ? 'Late since earlier today' : `Late by ${days} day${days === 1 ? '' : 's'}`);
