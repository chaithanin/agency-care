/**
 * What the search agent answers (`POST /search-agent/ask`): the browser's copy of the reply types in
 * api/src/search-agent/search-agent.rules.ts. No React here.
 */

export type RecordType = 'customer' | 'deal' | 'agency' | 'project' | 'user';

export interface PageCard { kind: 'page'; title: string; path: string; group: string; hint: string }
export interface RecordCard { kind: 'record'; type: RecordType; id: string; title: string; subtitle: string; link: string }
export interface FigureRow { label: string; value: number | string | null; format: 'count' | 'money' | 'date' | 'text'; hint?: string }
export interface FiguresCard { kind: 'figures'; title: string; link: string; rows: FigureRow[] }
export interface TaskCard {
  kind: 'task'; id: string; title: string; status: string; dueDate: string | null;
  overdueDays: number; agencyName: string | null; customerName: string | null;
}
export type AgentCard = PageCard | RecordCard | FiguresCard | TaskCard;

export interface SummaryRow { label: string; value: string }

export interface AddTaskBody {
  title: string; dueDate?: string; dueTime?: string; priority: 'medium'; visibility: 'managers';
  agencyId?: string; customerLeadId?: string; customerName?: string;
}

export type PreparedAction =
  | { kind: 'add_task'; summary: SummaryRow[]; body: AddTaskBody; needs: string | null }
  | { kind: 'add_information'; summary: SummaryRow[]; prefill: { type: string; agencyId: string | null; note: string } }
  | { kind: 'update_task'; summary: SummaryRow[]; taskId: string; title: string };

export interface AgentReply {
  text: string;
  cards: AgentCard[];
  action: PreparedAction | null;
  source: string | null;
  tool: string | null;
  refused: boolean;
  via: 'ai' | 'words';
}

/**
 * What a Confirm made, kept on its chat line, so the person can tap it and open it (owner, 2027-01-01:
 * "if I click in the task after you add it it open for me the task place and I can edit and add more
 * info to the task"). Only its kind and id are kept: where it opens is fixed here by the kind.
 */
export type MadeKind = 'task' | 'office_visit' | 'activity' | 'agency';
export interface Made { kind: MadeKind; id: string; title: string }

/** The thing's own page, where it is edited and added to: the same places the rest of the app opens. */
export function madeLink(m: Made): string | null {
  const id = typeof m?.id === 'string' ? m.id.trim() : '';
  if (!id) return null;
  const at = encodeURIComponent(id);
  switch (m.kind) {
    case 'task': return `/management/tasks/${at}`;
    case 'office_visit': return `/office-visits?open=${at}`;
    case 'activity': return `/visits/${at}`;
    case 'agency': return `/agencies/${at}`;
    default: return null;
  }
}

/** The task the server answered with, or nothing (a repeating task answers with a count, not a task). */
export function taskMade(data: { id?: unknown; title?: unknown } | undefined, title: string): Made[] {
  return typeof data?.id === 'string' && data.id.trim()
    ? [{ kind: 'task', id: data.id, title: typeof data.title === 'string' && data.title.trim() ? data.title : title }]
    : [];
}

/** What Add information saved (AddVisitDialog's `SavedVisit`): the visit or activity, and a new agency it made. */
export interface SavedThing { kind: 'office_visit' | 'activity'; id: string; title: string; agency?: { id: string; name: string } }

/** What Add information made; the new agency only for someone whose app has the agency page (`agencyPage`). */
export function visitMade(saved: SavedThing | undefined, agencyPage: boolean): Made[] {
  if (!saved || typeof saved.id !== 'string' || !saved.id.trim() || (saved.kind !== 'office_visit' && saved.kind !== 'activity')) return [];
  return [
    { kind: saved.kind, id: saved.id, title: saved.title || (saved.kind === 'activity' ? 'The activity' : 'The visit') },
    ...(saved.agency?.id && agencyPage ? [{ kind: 'agency' as const, id: saved.agency.id, title: saved.agency.name }] : []),
  ];
}

export const MADE_OPEN: Record<MadeKind, string> = {
  task: 'Open the task', office_visit: 'Open the visit', activity: 'Open the activity', agency: 'Open the agency',
};
export const MADE_HINT: Record<MadeKind, string> = {
  task: 'Edit it, add details, files and comments',
  office_visit: 'See it and edit it',
  activity: 'Write its report and add details',
  agency: 'Its profile and onboarding',
};

/** One line of the chat, kept in the browser for this tab (no table): what the person asked, and what came back. */
export type ChatLine =
  | { id: string; role: 'user'; text: string }
  | { id: string; role: 'agent'; reply: AgentReply; done?: 'confirmed' | 'cancelled'; made?: Made[] }
  | { id: string; role: 'error'; text: string };

/**
 * The fields of an action's body that Confirm may send, and nothing else: whatever the reply holds,
 * `POST /tasks` gets only what Add task itself sends.
 */
export function taskBodyToSend(b: AddTaskBody): AddTaskBody {
  const out: AddTaskBody = { title: String(b.title ?? '').slice(0, 200), priority: 'medium', visibility: 'managers' };
  if (b.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(b.dueDate)) out.dueDate = b.dueDate;
  if (out.dueDate && b.dueTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(b.dueTime)) out.dueTime = b.dueTime;
  if (b.agencyId) out.agencyId = String(b.agencyId);
  if (b.customerLeadId) out.customerLeadId = String(b.customerLeadId);
  if (b.customerName) out.customerName = String(b.customerName).slice(0, 200);
  return out;
}
