/**
 * The records behind each "History with us" figure on the agency page (owner, 15 Dec: each card
 * opens the list of what it counts, with the report text).
 *
 * Nine figures are listed by the server (`GET /agencies/:id/relationship/records?figure=`, api
 * relationship-records.rules), read with the same conditions the figure is counted with. Tasks done,
 * Tasks pending and Commission are counted on the page from the Tasks and Commission tabs' own
 * answers, so they are listed from those same answers here - a list cannot disagree with its number.
 */
import { taskBuckets, type AgencyTask } from './agencyProfile';
import { recordLink } from './agencyScores';
import type { StaffRef } from '../components/StaffName';

/** The figures the server lists. */
export type ServerFigure = 'won' | 'open' | 'customers' | 'visitedUs' | 'visits' | 'calls' | 'chats';
export type Figure = ServerFigure | 'tasksDone' | 'tasksPending' | 'commission';

export interface RelRecord {
  id: string;
  source: 'deal' | 'customer' | 'office_visit' | 'appointment' | 'plan' | 'phone_call' | 'chat' | 'task' | 'commission';
  date: string | null;
  time: string | null;
  type: string;
  title: string;
  who: StaffRef[];
  /** What was written on it. Null when nothing was, or when it is another seller's customer. */
  report: string | null;
  outcome: string | null;
  masked?: boolean;
  maskedLabel?: string;
  units?: number;
  value?: number | null;
}

export interface RecordsAnswer {
  agencyId: string;
  figure: ServerFigure;
  basis: string;
  /** How many the figure counted; `rows` carries the newest of them. */
  total: number;
  truncated: boolean;
  rows: RelRecord[];
}

export const isServerFigure = (f: Figure): f is ServerFigure => f !== 'tasksDone' && f !== 'tasksPending' && f !== 'commission';

/** Where a record opens: its own page, when there is one and the reader may open it. */
export function recordHref(r: Pick<RelRecord, 'source' | 'id' | 'masked'>): string | null {
  if (r.masked) return null;
  switch (r.source) {
    case 'plan': case 'customer': case 'deal': case 'office_visit': case 'appointment':
      return recordLink({ source: r.source, id: r.id });
    default:
      return null;
  }
}

const dayOf = (v?: string | null) => (v ? String(v).slice(0, 10) : null);

export const TASKS_BASIS = {
  tasksDone: 'Tasks on this agency marked done - the Done group of the Tasks tab.',
  tasksPending: 'Tasks on this agency neither done nor cancelled, overdue ones included - the Open and Overdue groups of the Tasks tab.',
} as const;

/** Done or pending tasks, by the Tasks tab's own grouping (`taskBuckets`), as the figure counts them. */
export function taskRecords(tasks: AgencyTask[], which: 'tasksDone' | 'tasksPending', today: string): RelRecord[] {
  const b = taskBuckets(tasks, today);
  const list = which === 'tasksDone' ? b.done : [...b.overdue, ...b.open];
  const overdue = new Set(b.overdue.map((t) => t.id));
  return list.map((t) => ({
    id: t.id,
    source: 'task',
    date: which === 'tasksDone' ? dayOf(t.doneAt) ?? dayOf(t.dueDate) : dayOf(t.dueDate),
    time: null,
    type: overdue.has(t.id) ? 'Overdue task' : 'Task',
    title: [t.title, t.customerName ? `customer ${t.customerName}` : null].filter(Boolean).join(' · '),
    who: t.assignedTo?.name ? [{ name: t.assignedTo.name }] : [],
    report: t.description?.trim() || null,
    outcome: [t.status, t.priority, t.tag].filter(Boolean).join(' · ') || null,
  }));
}

export interface CommissionEntry { id: string; type: string; amount: number | string; periodDate: string; description?: string | null }

export const COMMISSION_BASIS = 'Commission and bonus entries recorded against this agency - the list on its Commission tab.';

export function commissionRecords(entries: CommissionEntry[]): RelRecord[] {
  return entries.map((c) => ({
    id: c.id,
    source: 'commission',
    date: dayOf(c.periodDate),
    time: null,
    type: c.type === 'bonus' ? 'Bonus' : 'Commission',
    title: c.type === 'bonus' ? 'Bonus entry' : 'Commission entry',
    who: [],
    report: c.description?.trim() || null,
    outcome: null,
    value: Number(c.amount) || 0,
  }));
}
