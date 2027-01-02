/**
 * The search above every Management page (owner, 2026-12-08: "add search box that we can search
 * anything in this page and any page in management ... and also search from this date to this date").
 * One box and two dates, kept in the address (`q`, `from`, `to`), so they go along from page to page
 * and Back from a task returns to what was found. Plain functions in a `.ts` file: the api suite's
 * jest does not resolve `.tsx`.
 *
 * Which day each kind goes by is the server's rule, repeated here only in the words people read:
 * a task by the day it was first due, a meeting by its own date, a document by the day it was uploaded.
 *
 * Under them, on the pages that list tasks, two rows of chips (owner, 2026-12-29: "we need to have
 * option to search by agency related things or for customer follow up or sales follow up with
 * customer. So we can view it by category filter also"; asked which, "Both"): what a task is about,
 * and the calendar's kinds. Kept in the address too (`topic`, `kind`), beside the words and the dates.
 */
import { presetRange, type DateRange } from '../../components/dateRangePresets';
import { TASK_CATEGORIES } from '../../utils/myDayWork';
import { queryWords, textMatches } from '../../utils/textMatch';
import { monthRange, shiftYmd } from '../../utils/today';
import { MENU } from './mgmt';

/** `topic` and `kind` are there only when one is picked: none is All. */
export interface MgmtSearch { q: string; from: string; to: string; topic?: string; kind?: string }

/**
 * What a task is about. The server decides it from what the task records, never from its title
 * (api/src/management/task-topic.rules.ts); a test keeps these words the same as its.
 */
export const TASK_TOPICS = [
  { key: 'agency', label: 'Agency' },
  { key: 'customer', label: 'Customer follow-up' },
  { key: 'sales', label: 'Sales follow-up' },
  { key: 'internal', label: 'Internal' },
  { key: 'others', label: 'Others' },
] as const;
/** The calendar's kinds: Customer, Task, Call, Visit, Old customer, Sold, Others (task-category.rules.ts). */
export const TASK_KINDS = TASK_CATEGORIES;
/** The two rows, in the order they are shown. `param` is the name in the address and to the server. */
export const PICK_ROWS = [
  { param: 'topic', label: 'Topic', options: TASK_TOPICS },
  { param: 'kind', label: 'Kind', options: TASK_KINDS },
] as const;
export type PickParam = (typeof PICK_ROWS)[number]['param'];

const isDay = (v: string | null): v is string => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
/** A pick that is not one of the chips is no pick: an old link, a typo. */
const pickIn = (options: readonly { key: string }[], v: string | null) => (options.some((o) => o.key === v) ? v! : '');

export function readSearch(sp: URLSearchParams): MgmtSearch {
  const day = (k: string) => { const v = sp.get(k); return isDay(v) ? v : ''; };
  const topic = pickIn(TASK_TOPICS, sp.get('topic'));
  const kind = pickIn(TASK_KINDS, sp.get('kind'));
  return { q: (sp.get('q') ?? '').trim(), from: day('from'), to: day('to'), ...(topic ? { topic } : {}), ...(kind ? { kind } : {}) };
}
/** Words or dates: what the whole of Management is searched by. The chips are `picksOn`. */
export const searchOn = (s: MgmtSearch) => !!(queryWords(s.q).length || s.from || s.to);
export const picksOn = (s: Pick<MgmtSearch, 'topic' | 'kind'>) => !!(s.topic || s.kind);

/** The address with some of it changed. The page number belongs to the list that was there before. */
export function withParams(sp: URLSearchParams, change: Record<string, string | null | undefined>): URLSearchParams {
  const n = new URLSearchParams(sp);
  n.delete('page');
  for (const [k, v] of Object.entries(change)) { if (v) n.set(k, v); else n.delete(k); }
  return n;
}

/** The pages that answer this search themselves. Sales team tasks is the copy of All tasks for Sales. */
const SEARCHED = ['/management/my-tasks', '/management', '/management/tasks', '/management/team', '/management/documents', '/management/meetings', '/management/sales-tasks'];
export const answersSearch = (path: string) => SEARCHED.includes(path.replace(/\/+$/, ''));

/** The pages that list tasks, where the chips are offered. Sellers' tasks is a view of All tasks. */
const TASK_LISTS = ['/management/my-tasks', '/management', '/management/tasks', '/management/sales-tasks'];
export const answersPicks = (path: string) => TASK_LISTS.includes(path.replace(/\/+$/, ''));

/**
 * A link to another page of Management, with the search that is on. Reports and Settings have their
 * own. The chips go along to the other pages that list tasks; Team, Documents and Meetings have none.
 */
export function carrySearch(to: string, s: MgmtSearch): string {
  const [path, query = ''] = to.split('?');
  const words = searchOn(s) && answersSearch(path);
  const picks = picksOn(s) && answersPicks(path);
  if (!words && !picks) return to;
  const n = new URLSearchParams(query);
  if (words) for (const k of ['q', 'from', 'to'] as const) if (s[k]) n.set(k, s[k]);
  if (picks) for (const k of ['topic', 'kind'] as const) { const v = s[k]; if (v) n.set(k, v); }
  return `${path}?${n}`;
}

/** The chips as the server is asked for them: only those picked. */
export const picksParams = (s: Pick<MgmtSearch, 'topic' | 'kind'>): Record<string, string> =>
  ({ ...(s.topic ? { topic: s.topic } : {}), ...(s.kind ? { kind: s.kind } : {}) });

/** How many tasks each chip would show; `all` is the row's own total. Sent by the server or counted here. */
export interface PickCounts { topic: Record<string, number>; kind: Record<string, number> }

interface Sorted { topic?: { key: string } | null; category?: { key: string } | null }
const fits = (t: Sorted, s: Pick<MgmtSearch, 'topic' | 'kind'>) =>
  (!s.topic || t.topic?.key === s.topic) && (!s.kind || t.category?.key === s.kind);

/** The tasks of a list that is all here already that the chips keep. */
export const picked = <T extends Sorted>(rows: T[], s: Pick<MgmtSearch, 'topic' | 'kind'>): T[] =>
  (picksOn(s) ? rows.filter((t) => fits(t, s)) : rows);

/**
 * The counts beside the chips, for a list that is all here: each row counted with the other row's
 * pick on and not its own, as the server counts them (api task-topic.rules.ts `chipCounts`).
 */
export function pickCounts(rows: Sorted[], s: Pick<MgmtSearch, 'topic' | 'kind'>): PickCounts {
  const topic: Record<string, number> = Object.fromEntries(['all', ...TASK_TOPICS.map((o) => o.key)].map((k) => [k, 0]));
  const kind: Record<string, number> = Object.fromEntries(['all', ...TASK_KINDS.map((o) => o.key)].map((k) => [k, 0]));
  for (const t of rows) {
    if (fits(t, { kind: s.kind })) { topic.all += 1; if (t.topic && t.topic.key in topic) topic[t.topic.key] += 1; }
    if (fits(t, { topic: s.topic })) { kind.all += 1; if (t.category && t.category.key in kind) kind[t.category.key] += 1; }
  }
  return { topic, kind };
}

/** Where a search typed on the page of one task or one meeting goes: that page is not a list. */
export function searchPageFrom(path: string, hasHome: boolean): string {
  if (hasHome) return '/management';
  return path.startsWith('/management/meetings') ? '/management/meetings' : '/management/my-tasks';
}

/** What the box says it looks through, and what the dates mean, page by page. */
export function searchHelp(path: string, sellers = false): { box: string; dates: string } {
  const p = path.replace(/\/+$/, '');
  if (p === '/management/tasks' && sellers) return { box: 'Search a name', dates: 'Dates: the tasks finished in those days, due in them, or late since before them.' };
  // a name and nothing else is that person's tasks on the two boards (api: task-board.rules.ts namedPeople)
  if (p === '/management/tasks' || p === '/management/sales-tasks') {
    return { box: 'Search tasks: title, person, customer, unit, text of the report', dates: 'Dates: the day a task was first due. A name alone shows that person\'s tasks.' };
  }
  if (p === '/management/my-tasks') return { box: 'Search tasks: title, person, customer, unit, text of the report', dates: 'Dates: the day a task was first due.' };
  if (p === '/management/team') return { box: 'Search a name or position', dates: 'Dates: the tasks first due in those days.' };
  if (p === '/management/documents') return { box: 'Search documents: title, text, file name, who uploaded', dates: 'Dates: the day a document was uploaded.' };
  if (p === '/management/meetings') return { box: 'Search meetings: title, agenda, minutes, people, action items', dates: 'Dates: the day of the meeting.' };
  return {
    box: 'Search tasks, people, documents, meetings, reports',
    dates: 'Dates: a task by the day it was first due, a meeting by its date, a document by the day it was uploaded.',
  };
}

/** Is this day inside the dates? Both ends count; something with no day is in no date range. */
export const inDates = (day: string | null | undefined, s: { from: string; to: string }) =>
  (!s.from && !s.to) || (!!day && (!s.from || day.slice(0, 10) >= s.from) && (!s.to || day.slice(0, 10) <= s.to));

/**
 * The days of Sellers' tasks. From and To win over the quick periods; with one of them open, the other
 * is filled in, because that page counts over closed days: From alone runs to today (or to itself when
 * it is later), To alone covers the year before it.
 */
export function staffRange(sp: URLSearchParams, today: string): DateRange & { period: string } {
  const { from, to } = readSearch(sp);
  if (from || to) {
    return { period: 'custom', from: from || shiftYmd(to, -365), to: to || (from > today ? from : today) };
  }
  const period = sp.get('period') ?? 'today';
  if (period === 'month') return { period, ...monthRange(/^\d{4}-\d{2}$/.test(sp.get('month') ?? '') ? sp.get('month')! : today) };
  return { period, ...presetRange(period) };
}

// ── Pages ───────────────────────────────────────────────────────────────────

export interface PageHit { to: string; label: string; where: string }

/**
 * The sections of Reports, so "kpi" or "marketing" typed on Home finds the page. A mirror of
 * pages/ReportsHub.tsx, which is itself the list (a test holds the two together); `roles` and
 * `feature` hide what that page would not show.
 */
export const REPORT_SECTIONS: { key: string; label: string; roles?: string[]; feature?: 'omnichannel' }[] = [
  { key: 'manager', label: 'Manager Report', roles: ['super_admin', 'admin', 'manager', 'closer'] },
  { key: 'crm360', label: 'CRM 360°' },
  { key: 'reports', label: 'Reports' },
  { key: 'kpi', label: 'KPI' },
  { key: 'seller-report', label: 'Seller Report' },
  { key: 'sale-status', label: 'Sale Status' },
  // the Agency Support Manager and Businessman positions see it too; this search knows roles only
  { key: 'sales-holding', label: 'Sales & Holding', roles: ['super_admin', 'admin', 'manager', 'closer'] },
  { key: 'marketing', label: 'Marketing Report' },
  { key: 'incomplete-deals', label: 'Incomplete Deals' },
  { key: 'omnichannel', label: 'Omnichannel Overview', feature: 'omnichannel' },
];
const VIEWS: PageHit[] = [
  { to: '/management/tasks?view=calendar', label: 'Tasks on a calendar', where: 'All tasks' },
  { to: '/management/tasks?view=pipeline', label: 'Tasks as a pipeline', where: 'All tasks' },
  { to: '/management/tasks?filter=sellers', label: "Sellers' tasks", where: 'All tasks' },
  { to: '/management/tasks?filter=requests', label: 'Agency requests', where: 'All tasks' },
];

/** Pages of Management and sections of Reports whose name holds every word. */
export function pagesFound(q: string, role: string | null | undefined, featureOn: (key: 'omnichannel') => boolean): PageHit[] {
  if (!queryWords(q).length) return [];
  const pages: PageHit[] = [
    ...MENU.map((m) => ({ to: m.to, label: m.label, where: 'Management' })),
    ...VIEWS,
    ...REPORT_SECTIONS
      .filter((r) => (!r.roles || r.roles.includes(role ?? '')) && (!r.feature || featureOn(r.feature)))
      .map((r) => ({ to: `/reports?section=${r.key}`, label: r.label, where: 'Reports' })),
  ];
  return pages.filter((p) => textMatches([p.label, p.where], q));
}
